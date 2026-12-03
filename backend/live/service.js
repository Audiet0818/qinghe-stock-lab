/**
 * 实时行情服务：SQLite 缓存 + 采集任务 + 定时调度。
 *
 * 关键约束（UPGRADE-SPEC）：
 *   - 报价 TTL 60s、日线 TTL 6h；并发同股请求合并，同一时刻只有一个采集任务。
 *   - 手动刷新强制更新日线；定时/启动预热只补缺失或过期的日线。
 *   - 手动刷新若当前任务未覆盖请求股票，进入单一待执行队列并立即返回 status="queued" 的任务；
 *     当前任务结束后自动接着执行，保证请求的股票与强制日线最终落库。
 *   - 批量报价成功但缺少个别股票时，按 quote:<symbol> 做失败抑制（默认 15s），成功后清除。
 *   - 只用 provider 的固定 ASTOCKS，不接受任意外部 URL。
 *   - 缓存数据缺失且上游失败 -> LiveError 502；有旧数据 -> 标记 cache="stale"。
 *   - close() 清理定时器与待执行队列，并等待在途任务，避免测试挂起。
 */
import { randomUUID } from 'node:crypto';

import { DEFAULT_RANGE, RANGE_LENGTHS, isRange } from '../data/stocks.js';
import { LIVE_DEFAULTS, resolveLiveConfig } from './config.js';
import { LiveError } from './errors.js';
import { normalizeProvider, normalizeQuoteRow } from './provider-adapter.js';
import { openStore } from './store.js';

export const LIVE_DATA_SOURCE = 'tencent';

const SUMMARY_FIELDS = [
  'symbol',
  'name',
  'exchange',
  'sector',
  'currency',
  'price',
  'change',
  'changePercent',
];

const DETAIL_FIELDS = [
  'symbol',
  'name',
  'exchange',
  'sector',
  'currency',
  'price',
  'previousClose',
  'open',
  'high',
  'low',
  'volume',
  'marketCap',
  'change',
  'changePercent',
  'description',
];

function unique(list) {
  return [...new Set(list)];
}

function toIso(ms) {
  return new Date(ms).toISOString();
}

function messageOf(error) {
  if (!error) {
    return '采集失败';
  }
  if (error.code && error.message) {
    return error.code + ': ' + error.message;
  }
  return String(error.message ?? error);
}

function round4(value) {
  return Math.round(value * 10_000) / 10_000;
}

function pick(row, fields) {
  const result = {};
  for (const field of fields) {
    result[field] = row?.[field] ?? null;
  }
  return result;
}

async function mapLimit(items, limit, worker) {
  const queue = [...items];
  const size = Math.max(1, Math.min(limit, queue.length || 1));
  const runners = Array.from({ length: size }, async () => {
    while (queue.length > 0) {
      const item = queue.shift();
      await worker(item);
    }
  });
  await Promise.all(runners);
}

export function createLiveService(options = {}) {
  const config = resolveLiveConfig(options);
  const provider = normalizeProvider(options.provider);
  const clock = typeof options.now === 'function' ? options.now : () => Date.now();
  const logger = options.logger ?? console;
  const store = openStore({
    file: config.dbPath,
    persistent: config.persistent,
    maxHistoryPoints: config.maxHistoryPoints,
  });

  const providerId = provider.providerInfo?.id ?? LIVE_DATA_SOURCE;
  const allSymbols = [...provider.symbols];

  const stats = { hits: 0, misses: 0 };
  const failures = new Map();
  let active = null;
  let pending = null;
  let timer = null;
  let schedulerStarted = false;
  let nextRunAt = null;
  let closed = false;
  let lastSuccessAt = store.getState('lastSuccessAt');
  let lastAttemptAt = store.getState('lastAttemptAt');

  function quoteMissingError(symbol) {
    const error = new Error('上游未返回该股票报价（' + symbol + '）');
    error.code = 'PROVIDER_MISSING_QUOTE';
    return error;
  }

  // 硬中断后上次进程会留下 status=running 的任务；启动时按真实时间收尾，避免永久“采集中”。
  const recoveredJobs = store.recoverRunningJobs({
    finishedAt: toIso(nowMs()),
    error: 'PROCESS_RESTART: 进程重启，任务未正常结束',
  });
  if (recoveredJobs > 0) {
    logger.warn?.(`[qinghe-live] 已将 ${recoveredJobs} 个遗留未完成任务标记为 failed`);
  }

  function nowMs() {
    const value = clock();
    return value instanceof Date ? value.getTime() : Number(value);
  }

  function assertOpen() {
    if (closed) {
      throw new LiveError('LIVE_CLOSED', '实时服务已关闭', { status: 503 });
    }
  }

  function quoteStale(symbol, timeMs) {
    const row = store.getQuote(symbol);
    if (!row) {
      return true;
    }
    const fetched = Date.parse(row.fetchedAt);
    if (!Number.isFinite(fetched)) {
      return true;
    }
    return timeMs - fetched >= config.quoteTtlSeconds * 1000;
  }

  function historyStale(symbol, timeMs) {
    const snapshot = store.getHistory(symbol, 1);
    if (snapshot.points.length === 0) {
      return true;
    }
    const fetched = Date.parse(snapshot.fetchedAt ?? '');
    if (!Number.isFinite(fetched)) {
      return true;
    }
    return timeMs - fetched >= config.historyTtlSeconds * 1000;
  }

  function recentFailure(key, timeMs) {
    const entry = failures.get(key);
    if (!entry) {
      return null;
    }
    if (timeMs - entry.at > config.failureTtlMs) {
      failures.delete(key);
      return null;
    }
    return entry;
  }

  function recordFailure(key, error) {
    failures.set(key, { at: nowMs(), error });
  }

  async function collect({ quoteSymbols, historySymbols, forceHistory, signal }) {
    const startedMs = nowMs();
    const fetchedAt = toIso(startedMs);
    let quoteCount = 0;
    let quoteError = null;
    let historyCount = 0;
    const historyErrors = [];
    // successCount/failureCount 以“请求股票”为单位：任一环节失败即记入失败，避免与报价/日线行数混淆。
    const failedSymbols = new Set();
    const quotedSymbols = new Set();

    if (quoteSymbols.length > 0) {
      try {
        const entries = await provider.fetchQuotes([...quoteSymbols], { signal });
        const rows = (Array.isArray(entries) ? entries : []).map((entry) => (
          normalizeQuoteRow(entry, { fetchedAt, fallbackProvider: providerId })
        ));
        for (const row of rows) {
          quotedSymbols.add(row.symbol);
          failures.delete('quote:' + row.symbol);
        }
        quoteCount = store.upsertQuotes(rows);
        // 请求本身成功即清除全局失败；个别缺失只影响对应股票，避免连坐正常股票。
        failures.delete('quotes');
      } catch (error) {
        quoteError = error;
        recordFailure('quotes', error);
      }
      for (const symbol of quoteSymbols) {
        if (!quotedSymbols.has(symbol)) {
          failedSymbols.add(symbol);
          recordFailure('quote:' + symbol, quoteError ?? quoteMissingError(symbol));
        }
      }
    }

    if (historySymbols.length > 0) {
      const timeMs = nowMs();
      const targets = historySymbols.filter((symbol) => forceHistory || historyStale(symbol, timeMs));
      await mapLimit(targets, config.historyConcurrency, async (symbol) => {
        try {
          const payload = await provider.fetchHistory(symbol, { signal });
          const points = Array.isArray(payload?.history) ? payload.history : [];
          const written = store.upsertHistory(symbol, points, {
            asOf: payload?.asOf ?? null,
            fetchedAt,
            provider: payload?.provider ?? providerId,
          });
          if (written === 0) {
            throw new Error('上游未返回可用日线');
          }
          historyCount += written;
          failures.delete('history:' + symbol);
        } catch (error) {
          historyErrors.push({ symbol, error });
          failedSymbols.add(symbol);
          recordFailure('history:' + symbol, error);
        }
      });
    }

    const requestedSymbols = unique([...quoteSymbols, ...historySymbols]);
    const failureCount = requestedSymbols.filter((symbol) => failedSymbols.has(symbol)).length;
    const successCount = requestedSymbols.length - failureCount;
    let status = 'success';
    if (failureCount > 0) {
      status = successCount === 0 ? 'failed' : 'partial';
    }
    const firstError = quoteError ?? historyErrors[0]?.error ?? null;

    return {
      status,
      quoteCount,
      historyCount,
      successCount,
      failureCount,
      error: firstError ? messageOf(firstError) : null,
    };
  }

  function createJobRow(type, requested, status) {
    return store.createJob({
      id: randomUUID(),
      type,
      status,
      startedAt: toIso(nowMs()),
      requestedSymbols: requested,
    });
  }

  /** 启动一个已有任务行；startedMs 以真正开始采集为准，排队等待时间不计入 durationMs。 */
  function launchJob(job, { quoteSymbols = [], historySymbols = [], forceHistory = false } = {}) {
    const requested = unique([...quoteSymbols, ...historySymbols]);
    const startedMs = nowMs();
    const ref = {
      jobId: job.id,
      job,
      type: job.type,
      promise: null,
      startedMs,
      quoteSymbols: new Set(quoteSymbols),
      historySymbols: new Set(historySymbols),
      forceHistory: Boolean(forceHistory),
    };
    active = ref;

    ref.promise = (async () => {
      let outcome;
      try {
        outcome = await collect({ quoteSymbols, historySymbols, forceHistory });
      } catch (error) {
        outcome = {
          status: 'failed',
          quoteCount: 0,
          historyCount: 0,
          successCount: 0,
          failureCount: requested.length,
          error: messageOf(error),
        };
      }
      const finishedMs = nowMs();
      const finishedAt = toIso(finishedMs);
      const patch = {
        id: ref.jobId,
        status: outcome.status,
        finishedAt,
        successCount: outcome.successCount,
        failureCount: outcome.failureCount,
        quoteCount: outcome.quoteCount,
        historyCount: outcome.historyCount,
        durationMs: Math.max(0, finishedMs - startedMs),
        error: outcome.error,
      };
      try {
        ref.job = store.finishJob(patch);
        if (outcome.status !== 'failed' && (outcome.quoteCount > 0 || outcome.historyCount > 0)) {
          lastSuccessAt = finishedAt;
          store.setState('lastSuccessAt', finishedAt);
        }
        store.pruneJobs(config.maxJobWindow);
      } catch (error) {
        ref.job = { ...ref.job, ...patch };
        logger.error?.('[qinghe-live] 任务落库失败:', error?.message ?? error);
      } finally {
        if (active === ref) {
          active = null;
        }
        if (!closed) {
          try {
            drainPending();
          } catch (error) {
            logger.error?.('[qinghe-live] 启动排队任务失败:', error?.message ?? error);
          }
        }
      }
      return ref.job;
    })();

    return ref;
  }

  function startJob(type, options = {}) {
    assertOpen();
    const requested = unique([...(options.quoteSymbols ?? []), ...(options.historySymbols ?? [])]);
    if (requested.length === 0) {
      return null;
    }
    const job = createJobRow(type, requested, 'running');
    lastAttemptAt = job.startedAt;
    store.setState('lastAttemptAt', job.startedAt);
    return launchJob(job, options);
  }

  /**
   * 把请求合并进唯一的待执行队列：队列任务保持 status="queued"，
   * 当前任务结束后由 drainPending 接着执行；重复请求合并到同一行，避免任务重叠。
   */
  function enqueueJob(type, { quoteSymbols = [], historySymbols = [], forceHistory = false } = {}) {
    assertOpen();
    const requested = unique([...quoteSymbols, ...historySymbols]);
    if (requested.length === 0) {
      return null;
    }
    if (pending) {
      for (const symbol of quoteSymbols) {
        pending.quoteSymbols.add(symbol);
      }
      for (const symbol of historySymbols) {
        pending.historySymbols.add(symbol);
      }
      pending.forceHistory = pending.forceHistory || Boolean(forceHistory);
      if (type === 'manual') {
        pending.type = 'manual';
      }
      const merged = unique([...pending.quoteSymbols, ...pending.historySymbols]);
      pending.job = store.updateJobRequest(pending.job.id, {
        type: pending.type,
        requestedSymbols: merged,
      }) ?? pending.job;
      return { entry: pending, created: false };
    }
    const job = createJobRow(type, requested, 'queued');
    pending = {
      job,
      type,
      quoteSymbols: new Set(quoteSymbols),
      historySymbols: new Set(historySymbols),
      forceHistory: Boolean(forceHistory),
    };
    return { entry: pending, created: true };
  }

  function drainPending() {
    if (closed || active || !pending) {
      return;
    }
    const entry = pending;
    pending = null;
    const startedAt = toIso(nowMs());
    entry.job = store.markJobRunning(entry.job.id, startedAt) ?? entry.job;
    lastAttemptAt = startedAt;
    store.setState('lastAttemptAt', startedAt);
    launchJob(entry.job, {
      quoteSymbols: [...entry.quoteSymbols],
      historySymbols: [...entry.historySymbols],
      forceHistory: entry.forceHistory,
    });
  }

  /** 等待当前任务与待执行队列全部结束（测试、优雅关闭与外部脚本使用）。 */
  async function whenIdle() {
    for (;;) {
      if (active) {
        await active.promise.catch(() => undefined);
        continue;
      }
      if (!closed && pending) {
        drainPending();
        continue;
      }
      return;
    }
  }

  function freshNeeds({ quoteSymbols, historySymbols }) {
    const timeMs = nowMs();
    return {
      needQuotes: quoteSymbols.filter((symbol) => quoteStale(symbol, timeMs)),
      needHistory: historySymbols.filter((symbol) => historyStale(symbol, timeMs)),
    };
  }

  function activeCovers({ quoteSymbols, historySymbols }) {
    return Boolean(
      active
      && quoteSymbols.every((symbol) => active.quoteSymbols.has(symbol))
      && historySymbols.every((symbol) => active.historySymbols.has(symbol)),
    );
  }

  function hasCached({ quoteSymbols, historySymbols }) {
    const quotesOk = quoteSymbols.every((symbol) => Boolean(store.getQuote(symbol)));
    const historyOk = historySymbols.every((symbol) => store.getHistory(symbol, 1).points.length > 0);
    return { quotesOk, historyOk };
  }

  /**
   * 目录/详情按需取数：只补缺失或过期的部分，并等待在途任务避免重复采集。
   * 返回 { cache: 'hit' | 'miss' | 'stale' }。
   */
  async function ensureFresh({ quoteSymbols = [], historySymbols = [] } = {}) {
    assertOpen();
    const requested = unique([...quoteSymbols, ...historySymbols]);
    if (requested.length === 0) {
      stats.hits += 1;
      return { cache: 'hit' };
    }

    if (!active && pending) {
      drainPending();
    }

    let needs = freshNeeds({ quoteSymbols, historySymbols });
    if (needs.needQuotes.length === 0 && needs.needHistory.length === 0) {
      stats.hits += 1;
      return { cache: 'hit' };
    }

    // 同股并发合并：在途任务覆盖本次所需时直接等待它。
    if (activeCovers({ quoteSymbols, historySymbols })) {
      const waiting = active.promise;
      await waiting;
      needs = freshNeeds({ quoteSymbols, historySymbols });
      if (needs.needQuotes.length === 0 && needs.needHistory.length === 0) {
        stats.hits += 1;
        return { cache: 'hit' };
      }
    }

    // 其他任务在跑（不覆盖本次所需）时先让它结束，保持“同一时刻一个任务”。
    while (active) {
      const waiting = active.promise;
      await waiting;
      needs = freshNeeds({ quoteSymbols, historySymbols });
      if (needs.needQuotes.length === 0 && needs.needHistory.length === 0) {
        stats.hits += 1;
        return { cache: 'hit' };
      }
    }

    const cached = hasCached({
      quoteSymbols: needs.needQuotes,
      historySymbols: needs.needHistory,
    });
    const quoteFailure = needs.needQuotes.length > 0 && (
      Boolean(recentFailure('quotes', nowMs()))
      || needs.needQuotes.some((symbol) => recentFailure('quote:' + symbol, nowMs()))
    );
    const blockedByFailure = (
      quoteFailure
      || needs.needHistory.some((symbol) => recentFailure('history:' + symbol, nowMs()))
    );
    if (blockedByFailure) {
      if (!cached.quotesOk || !cached.historyOk) {
        const failure = recentFailure('quotes', nowMs())
          ?? needs.needQuotes.map((symbol) => recentFailure('quote:' + symbol, nowMs())).find(Boolean)
          ?? needs.needHistory.map((symbol) => recentFailure('history:' + symbol, nowMs())).find(Boolean);
        throw new LiveError(
          'LIVE_UPSTREAM_UNAVAILABLE',
          '实时行情暂不可用：' + messageOf(failure?.error),
          { status: 502, retryAfterSeconds: Math.ceil(config.failureTtlMs / 1000) },
        );
      }
      stats.hits += 1;
      return { cache: 'stale' };
    }

    stats.misses += 1;
    const jobRef = startJob('on-demand', {
      quoteSymbols: needs.needQuotes,
      historySymbols: needs.needHistory,
      forceHistory: false,
    });
    if (jobRef) {
      await jobRef.promise;
    }

    const after = freshNeeds({ quoteSymbols, historySymbols });
    if (after.needQuotes.length === 0 && after.needHistory.length === 0) {
      return { cache: 'miss' };
    }
    const afterCache = hasCached({ quoteSymbols, historySymbols });
    if (afterCache.quotesOk && afterCache.historyOk) {
      return { cache: 'stale' };
    }
    const failure = recentFailure('quotes', nowMs())
      ?? after.needQuotes.map((symbol) => recentFailure('quote:' + symbol, nowMs())).find(Boolean)
      ?? after.needHistory.map((symbol) => recentFailure('history:' + symbol, nowMs())).find(Boolean);
    throw new LiveError(
      'LIVE_UPSTREAM_UNAVAILABLE',
      '实时行情暂不可用：' + messageOf(failure?.error ?? jobRef?.job?.error),
      { status: 502, retryAfterSeconds: Math.ceil(config.failureTtlMs / 1000) },
    );
  }

  function quoteSnapshot(symbol) {
    const row = store.getQuote(symbol);
    return row ? pick(row, SUMMARY_FIELDS) : null;
  }

  function latestMarketAsOf() {
    const values = provider.symbols
      .map((symbol) => store.getQuote(symbol)?.asOf)
      .filter((value) => typeof value === 'string' && value !== '');
    return values.sort().at(-1) ?? null;
  }

  function listStocks(query = '', cache = 'hit') {
    const keyword = String(query ?? '').trim().toLowerCase();
    const items = provider.symbols
      .map((symbol) => quoteSnapshot(symbol))
      .filter(Boolean)
      .filter((item) => (
        keyword === ''
        || item.symbol.toLowerCase().includes(keyword)
        || String(item.name ?? '').toLowerCase().includes(keyword)
      ));
    const rows = provider.symbols.map((symbol) => store.getQuote(symbol)).filter(Boolean);
    const newest = rows.reduce((best, row) => (
      !best || Date.parse(row.fetchedAt) > Date.parse(best.fetchedAt) ? row : best
    ), null);
    const asOf = rows
      .map((row) => row.asOf)
      .filter((value) => typeof value === 'string')
      .sort()
      .at(-1) ?? null;
    return {
      items,
      total: items.length,
      dataSource: LIVE_DATA_SOURCE,
      asOf,
      metadata: {
        cache,
        fetchedAt: newest?.fetchedAt ?? null,
        provider: providerId,
      },
    };
  }

  async function listLiveStocks(query = '') {
    const result = await ensureFresh({ quoteSymbols: allSymbols });
    return listStocks(query, result.cache);
  }

  async function getStockDetail(symbol, range = DEFAULT_RANGE) {
    if (!isRange(range)) {
      throw new LiveError('INVALID_RANGE', '请选择 1W、1M、3M 或 1Y', { status: 400 });
    }
    const stock = provider.bySymbol.get(String(symbol));
    if (!stock) {
      throw new LiveError('STOCK_NOT_FOUND', '没有找到该股票，试试其他代码或名称', { status: 404 });
    }
    const result = await ensureFresh({ quoteSymbols: [stock.symbol], historySymbols: [stock.symbol] });
    const quote = store.getQuote(stock.symbol);
    if (!quote) {
      throw new LiveError('LIVE_UPSTREAM_UNAVAILABLE', '实时行情暂不可用：上游没有返回该股票报价', {
        status: 502,
        retryAfterSeconds: Math.ceil(config.failureTtlMs / 1000),
      });
    }
    const history = store.getHistory(stock.symbol, RANGE_LENGTHS[range]);
    if (history.points.length === 0) {
      throw new LiveError('LIVE_UPSTREAM_UNAVAILABLE', '实时行情暂不可用：上游没有返回该股票日线', {
        status: 502,
        retryAfterSeconds: Math.ceil(config.failureTtlMs / 1000),
      });
    }
    return {
      stock: pick(quote, DETAIL_FIELDS),
      history: history.points.map((point) => ({ date: point.date, close: point.close })),
      range,
      dataSource: LIVE_DATA_SOURCE,
      asOf: quote.asOf ?? null,
      metadata: {
        cache: result.cache,
        fetchedAt: [quote.fetchedAt, history.fetchedAt].filter(Boolean).sort().at(-1) ?? null,
        provider: providerId,
      },
      historyMetadata: {
        asOf: history.asOf ?? null,
        fetchedAt: history.fetchedAt ?? null,
        provider: history.provider ?? providerId,
      },
    };
  }

  function getStatus() {
    const total = stats.hits + stats.misses;
    return {
      provider: provider.providerInfo ?? { id: providerId, name: '腾讯财经' },
      storage: {
        engine: 'SQLite',
        persistent: config.persistent,
        stocks: provider.ASTOCKS.length,
        quotes: store.countQuotes(),
        historyPoints: store.countHistoryPoints(),
        jobs: store.countJobs(),
      },
      cache: {
        quoteTtlSeconds: config.quoteTtlSeconds,
        historyTtlSeconds: config.historyTtlSeconds,
        hits: stats.hits,
        misses: stats.misses,
        hitRate: total === 0 ? 0 : round4(stats.hits / total),
      },
      scheduler: {
        // enabled 代表 startScheduler 是否已启用；执行期间 timer 短暂为空不代表调度被关闭。
        enabled: schedulerStarted,
        intervalSeconds: config.intervalSeconds,
        nextRunAt,
        isRunning: active !== null,
        queued: pending !== null,
      },
      lastSuccessAt,
      lastAttemptAt,
      observedAt: toIso(nowMs()),
    };
  }

  function listJobs(limit = config.maxJobsListed) {
    const safeLimit = Number.isInteger(limit) && limit > 0
      ? Math.min(limit, config.maxJobWindow)
      : config.maxJobsListed;
    return {
      items: store.listJobs({ limit: safeLimit }),
      total: store.countJobs(),
    };
  }

  function requestRefresh({ symbols } = {}) {
    assertOpen();
    let requested;
    if (symbols === undefined || symbols === null) {
      requested = [...allSymbols];
    } else {
      if (!Array.isArray(symbols)) {
        throw new LiveError('INVALID_SYMBOLS', 'symbols 必须是股票代码数组', { status: 400 });
      }
      if (symbols.length === 0) {
        requested = [...allSymbols];
      } else {
        const unknown = [];
        for (const value of symbols) {
          if (typeof value !== 'string' || !provider.bySymbol.has(value)) {
            unknown.push(String(value));
          }
        }
        if (unknown.length > 0) {
          throw new LiveError('INVALID_SYMBOL', '不支持的股票代码：' + unknown.join(','), { status: 400 });
        }
        requested = unique(symbols);
      }
    }

    if (!active && pending) {
      drainPending();
    }

    const manualOptions = {
      quoteSymbols: requested,
      historySymbols: requested,
      forceHistory: true,
    };

    // 只有当前正在执行的 manual 任务已覆盖全部请求股票、且同样强制日线时才直接合并；
    // 否则进入待执行队列并立即返回 queued 任务，绝不阻塞 POST 等待大任务完成。
    if (
      active
      && active.type === 'manual'
      && active.forceHistory
      && activeCovers(manualOptions)
    ) {
      return { job: store.getJob(active.jobId) ?? active.job, merged: true, queued: false };
    }

    if (!active && !pending) {
      const jobRef = startJob('manual', manualOptions);
      return { job: jobRef.job, merged: false, queued: false, promise: jobRef.promise };
    }

    const queued = enqueueJob('manual', manualOptions);
    return { job: queued.entry.job, merged: !queued.created, queued: true };
  }

  function prewarm() {
    assertOpen();
    if (!active && pending) {
      drainPending();
    }
    const startupOptions = {
      quoteSymbols: allSymbols,
      historySymbols: allSymbols,
      forceHistory: false,
    };
    if (active && activeCovers(startupOptions)) {
      return { job: store.getJob(active.jobId) ?? active.job, merged: true, queued: false };
    }
    if (!active && !pending) {
      const jobRef = startJob('startup', startupOptions);
      return { job: jobRef.job, merged: false, queued: false, promise: jobRef.promise };
    }
    const queued = enqueueJob('startup', startupOptions);
    return { job: queued.entry.job, merged: !queued.created, queued: true };
  }

  function scheduleNext() {
    if (closed) {
      return;
    }
    const intervalMs = config.intervalSeconds * 1000;
    nextRunAt = toIso(nowMs() + intervalMs);
    timer = setTimeout(() => {
      timer = null;
      nextRunAt = null;
      if (closed) {
        return;
      }
      const run = async () => {
        if (!active && pending) {
          drainPending();
        } else if (!active) {
          const timeMs = nowMs();
          startJob('scheduled', {
            quoteSymbols: allSymbols,
            historySymbols: allSymbols.filter((symbol) => historyStale(symbol, timeMs)),
            forceHistory: false,
          });
        }
        const current = active;
        if (current) {
          await current.promise;
        }
      };
      run()
        .catch((error) => logger.error?.('[qinghe-live] 定时采集失败:', error?.message ?? error))
        .finally(scheduleNext);
    }, intervalMs);
    timer.unref?.();
  }

  function startScheduler() {
    assertOpen();
    if (schedulerStarted) {
      return;
    }
    schedulerStarted = true;
    scheduleNext();
  }

  function stopScheduler() {
    schedulerStarted = false;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    nextRunAt = null;
  }

  async function close() {
    if (closed) {
      return;
    }
    closed = true;
    stopScheduler();
    if (pending) {
      const abandoned = pending;
      pending = null;
      const requested = unique([...abandoned.quoteSymbols, ...abandoned.historySymbols]);
      try {
        store.finishJob({
          id: abandoned.job.id,
          status: 'failed',
          finishedAt: toIso(nowMs()),
          successCount: 0,
          failureCount: requested.length,
          quoteCount: 0,
          historyCount: 0,
          durationMs: 0,
          error: 'PROCESS_SHUTDOWN: 服务关闭前排队任务未开始',
        });
      } catch (error) {
        logger.error?.('[qinghe-live] 关闭排队任务失败:', error?.message ?? error);
      }
    }
    const running = active;
    if (running) {
      await running.promise.catch(() => undefined);
    }
    store.close();
  }

  return {
    config,
    providerInfo: provider.providerInfo,
    symbols: allSymbols,
    ensureFresh,
    listLiveStocks,
    getStockDetail,
    getStatus,
    latestMarketAsOf,
    listJobs,
    requestRefresh,
    prewarm,
    whenIdle,
    isClosed: () => closed,
    startScheduler,
    stopScheduler,
    close,
    store,
  };
}
