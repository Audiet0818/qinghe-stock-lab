/**
 * 场外信息采集服务：多源抓取 + 清洗去重评分 + SQLite 缓存 + 采集任务 + 定时调度。
 *
 * - provider / cleaner / store 均可注入，离线测试不访问网络。
 * - 同一 query_key 的并发请求共享一个抓取 Promise，避免重复采集。
 * - 缓存 TTL 内直接返回 SQLite 数据；手动抓取与 refresh=1 强制更新。
 * - 全部数据源失败时，有旧缓存返回 stale，无缓存抛 502 INTEL_UPSTREAM_UNAVAILABLE。
 * - createApp 不启动任何定时器；只有 server.js 调用 startScheduler/prewarm。
 */
import { randomUUID } from 'node:crypto';

import { listStocks } from '../data/stocks.js';
import { resolveLiveConfig } from '../live/config.js';
import { IntelError } from './errors.js';
import { openIntelStore } from './store.js';

const CORE_STOCKS = listStocks()
  .filter((stock) => /^[0-9]{6}$/.test(String(stock.symbol ?? '')))
  .map((stock) => ({ symbol: stock.symbol, name: stock.name }));

const CORE_BY_SYMBOL = new Map(CORE_STOCKS.map((stock) => [stock.symbol, stock]));
const CORE_BY_NAME = new Map(CORE_STOCKS.map((stock) => [stock.name, stock]));

const PREWARM_SYMBOLS = ['600519', '300750'];
const MAX_COLLECT_SYMBOLS = 20;
const CATEGORY_VALUES = ['all', 'news', 'announcement', 'report', 'flash', 'social'];
const SENTIMENT_VALUES = ['all', 'bullish', 'bearish', 'neutral', 'mixed'];
const SORT_VALUES = ['heat', 'relevance', 'time', 'sentiment_abs'];
const FALLBACK_FACTOR_CATALOG = Object.freeze([
  { id: 'geopolitics', name: '地缘政治' },
  { id: 'macro_policy', name: '宏观政策' },
  { id: 'industry_event', name: '行业事件' },
  { id: 'commodity_fx', name: '商品与汇率' },
  { id: 'social_sentiment', name: '社情情绪' },
  { id: 'governance_reg', name: '公司治理与监管' },
]);
const FACTOR_IDS = FALLBACK_FACTOR_CATALOG.map((factor) => factor.id);
const FACTOR_VALUES = ['all', ...FACTOR_IDS];
const SENTIMENT_LABELS = ['bullish', 'bearish', 'neutral', 'mixed'];
const PUBLIC_ITEM_FIELDS = [
  'id',
  'symbol',
  'stockName',
  'category',
  'source',
  'sourceName',
  'mergedSources',
  'title',
  'rawTitle',
  'summary',
  'rawSummary',
  'publishedAt',
  'rawPublishedAt',
  'url',
  'mediaName',
  'author',
  'rating',
  'cleaningRules',
  'relevanceScore',
  'heatScore',
  'sentiment',
  'fetchedAt',
];

function unique(list) {
  return [...new Set(list)];
}

function positiveInt(raw, fallback) {
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function round4(value) {
  return Math.round(value * 10_000) / 10_000;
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

function toIso(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value)) {
    return new Date().toISOString();
  }
  return new Date(value).toISOString();
}

function toIsoValue(value) {
  if (typeof value === 'string' && Number.isFinite(Date.parse(value))) {
    return value;
  }
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.toISOString();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return toIso(value);
  }
  return null;
}

function asTextResult(value) {
  if (typeof value === 'string') {
    return { cleaned: value, rulesApplied: [] };
  }
  if (value && typeof value === 'object') {
    return {
      cleaned: typeof value.cleaned === 'string' ? value.cleaned : '',
      rulesApplied: Array.isArray(value.rulesApplied) ? value.rulesApplied : [],
    };
  }
  return { cleaned: '', rulesApplied: [] };
}

function asTimeResult(value) {
  if (typeof value === 'string') {
    return { iso: value, rulesApplied: [] };
  }
  if (value && typeof value === 'object') {
    return {
      iso: typeof value.iso === 'string' ? value.iso : null,
      rulesApplied: Array.isArray(value.rulesApplied) ? value.rulesApplied : [],
    };
  }
  return { iso: null, rulesApplied: [] };
}

function categoryFromSource(source) {
  const text = String(source ?? '');
  if (text.includes('report')) {
    return 'report';
  }
  if (text.includes('flash')) {
    return 'flash';
  }
  if (text.includes('guba') || text.includes('social')) {
    return 'social';
  }
  if (text.includes('ann')) {
    return 'announcement';
  }
  return 'news';
}

function clamp(value, min, max, fallback = 0) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, number));
}

function defaultSentiment() {
  return {
    score: 0,
    label: 'neutral',
    confidence: 0,
    intensity: 'low',
    factors: [],
    entities: [],
    signals: [],
    transmission: [],
  };
}

function normalizeSentiment(raw, fallback = defaultSentiment()) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const previous = fallback && typeof fallback === 'object' ? fallback : defaultSentiment();
  return {
    score: clamp(source.score, -100, 100, clamp(previous.score, -100, 100, 0)),
    label: SENTIMENT_LABELS.includes(source.label)
      ? source.label
      : (SENTIMENT_LABELS.includes(previous.label) ? previous.label : 'neutral'),
    confidence: clamp(source.confidence, 0, 100, clamp(previous.confidence, 0, 100, 0)),
    intensity: ['low', 'medium', 'high'].includes(source.intensity)
      ? source.intensity
      : (['low', 'medium', 'high'].includes(previous.intensity) ? previous.intensity : 'low'),
    factors: Array.isArray(source.factors)
      ? source.factors.filter((value) => FACTOR_IDS.includes(value))
      : (Array.isArray(previous.factors) ? previous.factors : []),
    entities: Array.isArray(source.entities)
      ? source.entities.filter((value) => typeof value === 'string' && value !== '')
      : (Array.isArray(previous.entities) ? previous.entities : []),
    signals: Array.isArray(source.signals)
      ? source.signals.filter((entry) => entry && typeof entry === 'object')
      : (Array.isArray(previous.signals) ? previous.signals : []),
    transmission: Array.isArray(source.transmission)
      ? source.transmission.filter((entry) => entry && typeof entry === 'object')
      : (Array.isArray(previous.transmission) ? previous.transmission : []),
  };
}

function fallbackSummary(items) {
  const counts = { bullish: 0, bearish: 0, neutral: 0, mixed: 0 };
  const factors = new Map(FALLBACK_FACTOR_CATALOG.map((factor) => [factor.id, { count: 0, total: 0 }]));
  let scoreTotal = 0;
  for (const item of items) {
    const sentiment = normalizeSentiment(item?.sentiment);
    scoreTotal += sentiment.score;
    if (Object.prototype.hasOwnProperty.call(counts, sentiment.label)) {
      counts[sentiment.label] += 1;
    }
    for (const id of new Set(sentiment.factors)) {
      const bucket = factors.get(id);
      if (bucket) {
        bucket.count += 1;
        bucket.total += sentiment.score;
      }
    }
  }
  const total = items.length;
  const overallScore = total === 0 ? 0 : round4(scoreTotal / total);
  let overallLabel = 'neutral';
  if (overallScore >= 20) {
    overallLabel = 'bullish';
  } else if (overallScore <= -20) {
    overallLabel = 'bearish';
  }
  const topSignals = items
    .filter((item) => item?.sentiment)
    .slice()
    .sort((a, b) => Math.abs(b.sentiment.score ?? 0) - Math.abs(a.sentiment.score ?? 0))
    .slice(0, 5)
    .map((item) => ({
      id: item.id ?? null,
      title: item.title ?? '',
      sourceName: item.sourceName ?? item.source ?? '',
      score: Number(item.sentiment.score ?? 0),
      label: item.sentiment.label ?? 'neutral',
      factors: Array.isArray(item.sentiment.factors) ? item.sentiment.factors : [],
      entities: Array.isArray(item.sentiment.entities) ? item.sentiment.entities : [],
      transmission: Array.isArray(item.sentiment.transmission) ? item.sentiment.transmission : [],
    }));
  return {
    overallScore,
    overallLabel,
    counts,
    bullishRatio: total === 0 ? 0 : round4(counts.bullish / total),
    bearishRatio: total === 0 ? 0 : round4(counts.bearish / total),
    factorBreakdown: FALLBACK_FACTOR_CATALOG.map((factor) => {
      const bucket = factors.get(factor.id);
      return {
        id: factor.id,
        name: factor.name,
        count: bucket.count,
        avgScore: bucket.count === 0 ? 0 : round4(bucket.total / bucket.count),
      };
    }),
    topSignals,
  };
}

function readAuthor(value) {
  if (Array.isArray(value)) {
    return value.filter((entry) => typeof entry === 'string' && entry !== '').join(' / ') || null;
  }
  return typeof value === 'string' && value !== '' ? value : null;
}

function readSources(provider) {
  try {
    if (typeof provider.info === 'function') {
      const info = provider.info();
      if (Array.isArray(info)) {
        return info;
      }
    }
  } catch {
    // 元信息失败不影响采集。
  }
  return Array.isArray(provider.sources) ? provider.sources : [];
}

function publicItem(item) {
  const result = {};
  for (const field of PUBLIC_ITEM_FIELDS) {
    result[field] = item?.[field] ?? null;
  }
  return result;
}

function resolveQuery(raw) {
  const query = typeof raw === 'string' ? raw.trim() : '';
  if (query === '' || query === 'global' || query === '全球信号') {
    return {
      key: 'global',
      query,
      queryType: 'global',
      symbol: null,
      stockName: null,
      fetchQuery: 'global',
    };
  }

  if (/^[0-9]{6}$/.test(query)) {
    const stock = CORE_BY_SYMBOL.get(query);
    return {
      key: 'symbol:' + query,
      query,
      queryType: 'symbol',
      symbol: query,
      stockName: stock?.name ?? null,
      fetchQuery: query,
    };
  }

  const byName = CORE_BY_NAME.get(query);
  if (byName) {
    return {
      key: 'symbol:' + byName.symbol,
      query,
      queryType: 'symbol',
      symbol: byName.symbol,
      stockName: byName.name,
      fetchQuery: byName.symbol,
    };
  }

  return {
    key: 'keyword:' + query.toLowerCase(),
    query,
    queryType: 'keyword',
    symbol: null,
    stockName: null,
    fetchQuery: query,
  };
}

function symbolTarget(symbol, { force = false } = {}) {
  const stock = CORE_BY_SYMBOL.get(symbol);
  return {
    key: 'symbol:' + symbol,
    query: symbol,
    queryType: 'symbol',
    symbol,
    stockName: stock?.name ?? null,
    fetchQuery: symbol,
    force: Boolean(force),
  };
}

export function createIntelService(options = {}) {
  const config = resolveLiveConfig({ dbPath: options.dbPath, persistent: options.persistent });
  const provider = options.provider;
  if (!provider || typeof provider.fetchIntel !== 'function') {
    throw new TypeError('createIntelService 需要注入带 fetchIntel 的 provider');
  }
  if (!options.cleaner) {
    throw new TypeError('createIntelService 需要注入 cleaner');
  }

  const cleaner = options.cleaner;
  const sentimentOption = options.sentiment;
  const sentimentApi = sentimentOption?.analyzeSentiment
    ? sentimentOption
    : (sentimentOption?.default?.analyzeSentiment ? sentimentOption.default : null);
  const factorCatalog = Array.isArray(sentimentApi?.FACTOR_CATALOG) && sentimentApi.FACTOR_CATALOG.length > 0
    ? sentimentApi.FACTOR_CATALOG
    : FALLBACK_FACTOR_CATALOG;
  const clock = typeof options.now === 'function' ? options.now : () => Date.now();
  const logger = options.logger ?? console;
  const ttlSeconds = positiveInt(
    options.ttlSeconds ?? process.env.QINGHE_INTEL_TTL_SECONDS,
    600,
  );
  const intervalSeconds = Math.max(5, positiveInt(
    options.intervalSeconds ?? process.env.QINGHE_INTEL_INTERVAL_SECONDS,
    900,
  ));
  const store = options.store ?? openIntelStore({
    file: config.dbPath,
    persistent: config.persistent,
  });
  const dbPath = store.file ?? config.dbPath;
  const persistent = store.persistent ?? config.persistent;
  const sources = readSources(provider);

  const stats = { hits: 0, misses: 0 };
  const inflight = new Map();
  let active = null;
  let pending = null;
  let timer = null;
  let schedulerStarted = false;
  let nextRunAt = null;
  let closed = false;
  let lastSuccessAt = null;

  try {
    const recovered = store.recoverInterruptedJobs({
      finishedAt: nowIso(),
      error: 'PROCESS_RESTART: 进程重启，采集任务未正常结束',
    });
    if (recovered > 0) {
      logger.warn?.('[qinghe-intel] 已将 ' + recovered + ' 个遗留采集任务标记为 failed');
    }
  } catch (error) {
    logger.warn?.('[qinghe-intel] 遗留任务恢复失败:', error?.message ?? error);
  }

  try {
    const recent = store.listJobs({ limit: 20 }) ?? [];
    const latest = recent.find((job) => job.status === 'success' || job.status === 'partial');
    lastSuccessAt = latest?.finishedAt ?? null;
  } catch {
    lastSuccessAt = null;
  }

  function nowMs() {
    const value = clock();
    if (value instanceof Date) {
      return value.getTime();
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
    const parsed = Date.parse(String(value));
    return Number.isFinite(parsed) ? parsed : Date.now();
  }

  function nowIso() {
    return toIso(nowMs());
  }

  function assertOpen() {
    if (closed) {
      throw new IntelError('INTEL_CLOSED', '场外信息服务已关闭', { status: 503 });
    }
  }

  function cacheFresh(cache, timeMs = nowMs()) {
    if (!cache) {
      return false;
    }
    const fetched = Date.parse(cache.fetchedAt ?? '');
    if (!Number.isFinite(fetched)) {
      return false;
    }
    return timeMs - fetched < ttlSeconds * 1000;
  }

  let sentimentWarned = false;

  function analyzeItem(item, target) {
    if (typeof sentimentApi?.analyzeSentiment === 'function') {
      try {
        return normalizeSentiment(sentimentApi.analyzeSentiment(item, {
          query: target.query,
          symbol: target.symbol,
          stockName: target.stockName,
        }));
      } catch (error) {
        if (!sentimentWarned) {
          sentimentWarned = true;
          logger.warn?.('[qinghe-intel] 情感分析失败，使用中性结果:', error?.message ?? error);
        }
      }
    }
    return defaultSentiment();
  }

  function buildSentimentSummary(items) {
    if (typeof sentimentApi?.summarizeSentiment === 'function') {
      try {
        const summary = sentimentApi.summarizeSentiment(items);
        if (summary && typeof summary === 'object' && !Array.isArray(summary)) {
          return summary;
        }
      } catch (error) {
        if (!sentimentWarned) {
          sentimentWarned = true;
          logger.warn?.('[qinghe-intel] 情感聚合失败，使用本地聚合:', error?.message ?? error);
        }
      }
    }
    return fallbackSummary(items);
  }

  function processRawItems(rawItems, target) {
    const list = Array.isArray(rawItems) ? rawItems : [];
    const cleaned = [];

    for (const raw of list) {
      if (!raw || typeof raw !== 'object') {
        continue;
      }
      const title = asTextResult(cleaner.cleanText(raw.rawTitle ?? '', {
        stockName: target.stockName ?? null,
        stripCompanyPrefix: true,
      }));
      if (title.cleaned === '') {
        continue;
      }
      const summary = asTextResult(cleaner.cleanText(raw.rawSummary ?? '', {
        stockName: target.stockName ?? null,
        stripCompanyPrefix: false,
      }));
      const published = asTimeResult(cleaner.normalizeTimestamp(raw.rawPublishedAt));
      const rules = unique([
        ...title.rulesApplied,
        ...summary.rulesApplied,
        ...published.rulesApplied,
      ]);
      const source = typeof raw.source === 'string' && raw.source !== '' ? raw.source : 'unknown';
      cleaned.push({
        externalId: raw.externalId ?? null,
        source,
        sourceName: raw.sourceName ?? source,
        category: raw.category ?? categoryFromSource(source),
        symbol: raw.symbol ?? target.symbol ?? null,
        stockName: raw.stockName ?? target.stockName ?? null,
        title: title.cleaned,
        rawTitle: typeof raw.rawTitle === 'string' ? raw.rawTitle : '',
        summary: summary.cleaned,
        rawSummary: typeof raw.rawSummary === 'string' ? raw.rawSummary : '',
        publishedAt: published.iso,
        rawPublishedAt: raw.rawPublishedAt ?? null,
        url: raw.url ?? null,
        mediaName: raw.mediaName ?? null,
        author: readAuthor(raw.author),
        rating: raw.rating ?? null,
        cleaningRules: rules,
        mergedSources: [source],
        extra: raw.extra ?? null,
      });
    }

    const deduped = cleaner.deduplicateItems(cleaned);
    const dedupedItems = Array.isArray(deduped?.items) ? deduped.items : cleaned;
    const scored = cleaner.scoreItems(dedupedItems, {
      query: target.query,
      symbol: target.symbol,
      stockName: target.stockName,
      nowMs: nowMs(),
    });
    const scoredItems = Array.isArray(scored) ? scored : dedupedItems;
    const items = scoredItems.map((item) => ({
      ...item,
      sentiment: analyzeItem(item, target),
    }));
    const byCategory = { news: 0, announcement: 0, report: 0, flash: 0, social: 0 };
    for (const item of items) {
      const category = item.category;
      if (Object.prototype.hasOwnProperty.call(byCategory, category)) {
        byCategory[category] += 1;
      }
    }

    return {
      items,
      rawCount: list.length,
      cleanedCount: cleaned.length,
      dedupedCount: Number.isInteger(deduped?.dedupedCount)
        ? deduped.dedupedCount
        : Math.max(0, cleaned.length - dedupedItems.length),
      byCategory,
    };
  }

  async function fetchAndStore(target) {
    const beforeMs = nowMs();
    let result;
    try {
      result = await provider.fetchIntel({
        query: target.fetchQuery,
        symbol: target.symbol,
        stockName: target.stockName,
        limit: 12,
      });
    } catch (error) {
      throw new IntelError('INTEL_UPSTREAM_UNAVAILABLE', '场外信息暂不可用：' + messageOf(error), {
        status: 502,
        cause: error,
        retryAfterSeconds: 30,
      });
    }

    const sourcesStatus = Array.isArray(result?.sourcesStatus) ? result.sourcesStatus : [];
    const okSources = sourcesStatus.filter((entry) => entry && entry.ok === true).length;
    if (sourcesStatus.length > 0 && okSources === 0) {
      const failed = sourcesStatus.find((entry) => entry?.error);
      const upstream = new IntelError(
        'INTEL_UPSTREAM_UNAVAILABLE',
        '场外信息暂不可用：全部数据源失败' + (failed?.error ? '（' + failed.error + '）' : ''),
        { status: 502, retryAfterSeconds: 30 },
      );
      upstream.sourcesStatus = sourcesStatus;
      throw upstream;
    }

    const rawItems = Array.isArray(result?.rawItems) ? result.rawItems : [];
    const fetchedAt = toIsoValue(result?.fetchedAt) ?? toIso(beforeMs);
    const processed = processRawItems(rawItems, target);
    let written = 0;
    let newCount = 0;

    try {
      store.transaction(() => {
        const before = store.countItems({ query: target.key });
        written = store.upsertItems(processed.items, {
          queryKey: target.key,
          fetchedAt,
        });
        const after = store.countItems({ query: target.key });
        newCount = Math.max(0, after - before);
        const queryStats = {
          rawCount: processed.rawCount,
          cleanedCount: processed.cleanedCount,
          dedupedCount: processed.dedupedCount,
          storedCount: written,
          byCategory: processed.byCategory,
        };
        store.saveQueryCache({
          queryKey: target.key,
          query: target.query,
          queryType: target.queryType,
          symbol: target.symbol,
          stockName: target.stockName,
          fetchedAt,
          sourcesStatus,
          stats: queryStats,
        });
      });
    } catch (error) {
      if (error instanceof IntelError) {
        throw error;
      }
      throw new IntelError('INTEL_STORAGE_ERROR', '场外信息入库失败：' + messageOf(error), {
        status: 500,
        cause: error,
      });
    }

    lastSuccessAt = fetchedAt;
    return {
      skipped: false,
      fetchedAt,
      sourcesStatus,
      stats: {
        rawCount: processed.rawCount,
        cleanedCount: processed.cleanedCount,
        dedupedCount: processed.dedupedCount,
        storedCount: written,
        byCategory: processed.byCategory,
      },
      newCount,
    };
  }

  async function collectTarget(target, { force = false } = {}) {
    assertOpen();
    if (!force) {
      const cache = store.getQueryCache(target.key);
      if (cacheFresh(cache)) {
        return {
          skipped: true,
          fetchedAt: cache.fetchedAt,
          sourcesStatus: cache.sourcesStatus,
          stats: cache.stats,
          newCount: 0,
        };
      }
    }

    const running = inflight.get(target.key);
    if (running) {
      return running;
    }

    let promise;
    promise = fetchAndStore(target).finally(() => {
      if (inflight.get(target.key) === promise) {
        inflight.delete(target.key);
      }
    });
    inflight.set(target.key, promise);
    return promise;
  }

  function createDeferred() {
    let resolve;
    const promise = new Promise((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }

  function targetsFromList(targets, force) {
    const map = new Map();
    for (const target of targets) {
      if (!target?.key) {
        continue;
      }
      const normalized = { ...target, force: Boolean(force) };
      map.set(target.key, normalized);
    }
    return [...map.values()];
  }

  function jobQueryOf(targets) {
    return targets.length === 1 ? targets[0].query : null;
  }

  function jobSymbolsOf(targets) {
    return unique(targets.map((target) => target.symbol).filter((symbol) => typeof symbol === 'string'));
  }

  function createJobRow(type, targets, status) {
    return store.createJob({
      id: randomUUID(),
      type,
      status,
      startedAt: nowIso(),
      query: jobQueryOf(targets),
      symbols: jobSymbolsOf(targets),
    });
  }

  function activeCovers(targets, force) {
    return Boolean(
      active
      && (!force || active.force)
      && targets.every((target) => active.keySet.has(target.key))
    );
  }

  function mergeIntoPending(entry, targets, force) {
    let changed = false;
    for (const target of targets) {
      if (!entry.keySet.has(target.key)) {
        entry.targets.push(target);
        entry.keySet.add(target.key);
        changed = true;
      }
    }
    entry.force = entry.force || Boolean(force);
    if (changed || force) {
      entry.job = store.updateJobRequest(entry.job.id, {
        query: jobQueryOf(entry.targets),
        symbols: jobSymbolsOf(entry.targets),
      }) ?? entry.job;
    }
    return entry;
  }

  function makeEntry(job, targets, type, force, status) {
    const deferred = createDeferred();
    return {
      job,
      targets,
      type,
      force: Boolean(force),
      status,
      keySet: new Set(targets.map((target) => target.key)),
      results: new Map(),
      lastError: null,
      done: deferred.promise,
      resolveDone: deferred.resolve,
      running: false,
    };
  }

  function finishEntry(entry, patch) {
    const finishedAt = nowIso();
    const startedMs = Date.parse(entry.startedAt ?? finishedAt);
    const finishedMs = Date.parse(finishedAt);
    const durationMs = Number.isFinite(startedMs) && Number.isFinite(finishedMs)
      ? Math.max(0, finishedMs - startedMs)
      : 0;
    try {
      entry.job = store.finishJob({
        id: entry.job.id,
        status: patch.status,
        finishedAt,
        successCount: patch.successCount,
        failureCount: patch.failureCount,
        itemCount: patch.itemCount,
        newCount: patch.newCount,
        durationMs,
        error: patch.error,
        stats: {
          targets: patch.results,
        },
      }) ?? entry.job;
      store.pruneJobs(200);
    } catch (error) {
      logger.error?.('[qinghe-intel] 采集任务落库失败:', error?.message ?? error);
      entry.job = { ...entry.job, status: patch.status, finishedAt, ...patch };
    }
  }

  async function runEntry(entry) {
    entry.running = true;
    entry.startedAt = nowIso();
    if (entry.status === 'queued') {
      entry.job = store.markJobRunning(entry.job.id, entry.startedAt) ?? entry.job;
    }
    let successCount = 0;
    let failureCount = 0;
    let itemCount = 0;
    let newCount = 0;
    let firstError = null;
    const results = [];

    for (const target of entry.targets) {
      if (closed) {
        failureCount += 1;
        const error = new IntelError('INTEL_CLOSED', '场外信息服务已关闭', { status: 503 });
        entry.lastError = entry.lastError ?? error;
        entry.results.set(target.key, { key: target.key, ok: false, error: messageOf(error) });
        results.push({ key: target.key, ok: false, skipped: false, error: messageOf(error) });
        continue;
      }
      try {
        const outcome = await collectTarget(target, { force: entry.force });
        successCount += 1;
        itemCount += Number(outcome?.stats?.storedCount ?? 0);
        newCount += Number(outcome?.newCount ?? 0);
        entry.results.set(target.key, {
          key: target.key,
          ok: true,
          skipped: Boolean(outcome?.skipped),
          sourcesStatus: outcome?.sourcesStatus ?? [],
          fetchedAt: outcome?.fetchedAt ?? null,
        });
        results.push({
          key: target.key,
          ok: true,
          skipped: Boolean(outcome?.skipped),
          storedCount: Number(outcome?.stats?.storedCount ?? 0),
        });
      } catch (error) {
        failureCount += 1;
        firstError = firstError ?? error;
        entry.lastError = entry.lastError ?? error;
        entry.results.set(target.key, {
          key: target.key,
          ok: false,
          sourcesStatus: error?.sourcesStatus ?? [],
          error: messageOf(error),
        });
        results.push({ key: target.key, ok: false, skipped: false, error: messageOf(error) });
      }
    }

    const status = failureCount === 0 ? 'success' : (successCount === 0 ? 'failed' : 'partial');
    finishEntry(entry, {
      status,
      successCount,
      failureCount,
      itemCount,
      newCount,
      error: firstError ? messageOf(firstError) : null,
      results,
    });
  }

  function launchEntry(entry) {
    active = entry;
    entry.promise = runEntry(entry)
      .catch((error) => {
        logger.error?.('[qinghe-intel] 采集任务异常:', error?.message ?? error);
        finishEntry(entry, {
          status: 'failed',
          successCount: 0,
          failureCount: entry.targets.length,
          itemCount: 0,
          newCount: 0,
          error: messageOf(error),
          results: entry.targets.map((target) => ({ key: target.key, ok: false, error: messageOf(error) })),
        });
        return entry.job;
      })
      .finally(() => {
        entry.running = false;
        if (active === entry) {
          active = null;
        }
        entry.resolveDone(entry.job);
        if (!closed) {
          drainPending();
        }
      });
    return entry;
  }

  function drainPending() {
    if (closed || active || !pending) {
      return;
    }
    const entry = pending;
    pending = null;
    launchEntry(entry);
  }

  function enqueueTargets(rawTargets, { type = 'manual', force = false } = {}) {
    assertOpen();
    const targets = targetsFromList(rawTargets, force);
    if (targets.length === 0) {
      return null;
    }

    if (active && activeCovers(targets, force)) {
      return { entry: active, job: active.job, merged: true, queued: false };
    }

    if (pending) {
      mergeIntoPending(pending, targets, force);
      return { entry: pending, job: pending.job, merged: true, queued: true };
    }

    if (!active) {
      const job = createJobRow(type, targets, 'running');
      const entry = makeEntry(job, targets, type, force, 'running');
      launchEntry(entry);
      return { entry, job: entry.job, merged: false, queued: false };
    }

    const job = createJobRow(type, targets, 'queued');
    pending = makeEntry(job, targets, type, force, 'queued');
    return { entry: pending, job: pending.job, merged: false, queued: true };
  }

  function resolveCollectTargets({ query, symbols } = {}) {
    if (query !== undefined && query !== null && typeof query !== 'string') {
      throw new IntelError('INVALID_QUERY', 'query 必须是字符串', { status: 400 });
    }
    const text = typeof query === 'string' ? query.trim() : '';
    if (text !== '') {
      return [resolveQuery(text)];
    }

    if (symbols !== undefined && symbols !== null) {
      if (!Array.isArray(symbols)) {
        throw new IntelError('INVALID_SYMBOLS', 'symbols 必须是股票代码数组', { status: 400 });
      }
      if (symbols.length > MAX_COLLECT_SYMBOLS) {
        throw new IntelError('INVALID_SYMBOLS', 'symbols 最多 ' + MAX_COLLECT_SYMBOLS + ' 个', { status: 400 });
      }
      const list = unique(symbols.map((value) => (typeof value === 'string' ? value.trim() : '')));
      if (list.some((symbol) => !/^[0-9]{6}$/.test(symbol))) {
        throw new IntelError('INVALID_SYMBOLS', 'symbols 只支持 6 位股票代码', { status: 400 });
      }
      if (list.length > 0) {
        return list.map((symbol) => symbolTarget(symbol));
      }
    }

    return CORE_STOCKS.map((stock) => symbolTarget(stock.symbol));
  }

  function buildResult(resolved, cache, cacheState, sourcesStatus) {
    const category = resolved.category ?? 'all';
    const sort = resolved.sort ?? 'heat';
    const limit = resolved.limit ?? 30;
    const sentiment = resolved.sentiment ?? 'all';
    const factor = resolved.factor ?? 'all';
    const items = store.queryItems({
      query: resolved.key,
      category,
      sentiment,
      factor,
      sort,
      limit,
    });
    const total = store.countItems({ query: resolved.key, category, sentiment, factor });
    const byCategory = store.countByCategory({ query: resolved.key });
    const summaryItems = store.queryItems({
      query: resolved.key,
      category,
      sort: 'time',
      limit: 500,
    });
    const sentimentSummary = buildSentimentSummary(summaryItems);
    const cacheStats = cache?.stats ?? {};
    const storedFallback = store.countItems({ query: resolved.key });
    return {
      query: resolved.query,
      queryType: resolved.queryType,
      symbol: resolved.symbol ?? null,
      stockName: resolved.stockName ?? null,
      category,
      sort,
      items: items.map(publicItem),
      total,
      stats: {
        rawCount: Number(cacheStats.rawCount ?? 0),
        cleanedCount: Number(cacheStats.cleanedCount ?? 0),
        dedupedCount: Number(cacheStats.dedupedCount ?? 0),
        storedCount: Number(cacheStats.storedCount ?? storedFallback),
        byCategory,
      },
      sentimentSummary,
      sourcesStatus: Array.isArray(sourcesStatus)
        ? sourcesStatus
        : (Array.isArray(cache?.sourcesStatus) ? cache.sourcesStatus : []),
      metadata: {
        cache: cacheState,
        fetchedAt: cache?.fetchedAt ?? null,
        ttlSeconds,
      },
    };
  }

  async function queryIntel(input = {}) {
    assertOpen();
    const rawQuery = input.q;
    if (rawQuery !== undefined && rawQuery !== null && typeof rawQuery !== 'string') {
      throw new IntelError('INVALID_QUERY', 'q 必须是字符串', { status: 400 });
    }
    const query = typeof rawQuery === 'string' ? rawQuery.trim() : '';
    const category = input.category === undefined ? 'all' : String(input.category);
    const sort = input.sort === undefined ? 'heat' : String(input.sort);
    const sentiment = input.sentiment === undefined ? 'all' : String(input.sentiment);
    const factor = input.factor === undefined ? 'all' : String(input.factor);
    const limit = input.limit === undefined ? 30 : Number(input.limit);
    if (!CATEGORY_VALUES.includes(category)) {
      throw new IntelError('INVALID_CATEGORY', 'category 只支持 all、news、announcement、report、flash、social', { status: 400 });
    }
    if (!SENTIMENT_VALUES.includes(sentiment)) {
      throw new IntelError('INVALID_SENTIMENT', 'sentiment 只支持 all、bullish、bearish、neutral、mixed', { status: 400 });
    }
    if (!FACTOR_VALUES.includes(factor)) {
      throw new IntelError('INVALID_FACTOR', 'factor 只支持 all 或 6 个情感因素之一', { status: 400 });
    }
    if (!SORT_VALUES.includes(sort)) {
      throw new IntelError('INVALID_SORT', 'sort 只支持 heat、relevance、time、sentiment_abs', { status: 400 });
    }
    if (!Number.isInteger(limit) || limit <= 0 || limit > 100) {
      throw new IntelError('INVALID_LIMIT', 'limit 必须是 1 到 100 的整数', { status: 400 });
    }

    const resolved = {
      ...resolveQuery(query),
      category,
      sentiment,
      factor,
      sort,
      limit,
    };
    const refresh = input.refresh === true || input.refresh === 1 || input.refresh === '1';
    const cache = store.getQueryCache(resolved.key);
    if (cache && cacheFresh(cache) && !refresh) {
      stats.hits += 1;
      return buildResult(resolved, cache, 'hit');
    }

    stats.misses += 1;
    const force = refresh || !cacheFresh(cache);
    let enqueued;
    try {
      enqueued = enqueueTargets([resolved], {
        type: 'on-demand',
        force,
      });
    } catch (error) {
      if (cache) {
        return buildResult(resolved, cache, 'stale', cache.sourcesStatus);
      }
      throw error;
    }

    if (!enqueued) {
      if (cache) {
        return buildResult(resolved, cache, 'stale', cache.sourcesStatus);
      }
      throw new IntelError('INTEL_UPSTREAM_UNAVAILABLE', '场外信息暂不可用', { status: 502 });
    }

    await enqueued.entry.done;
    const result = enqueued.entry.results.get(resolved.key);
    const latest = store.getQueryCache(resolved.key);

    if (!result || result.ok !== true) {
      if (latest) {
        return buildResult(resolved, latest, 'stale', result?.sourcesStatus ?? latest.sourcesStatus);
      }
      const error = enqueued.entry.lastError;
      if (error instanceof IntelError) {
        throw error;
      }
      throw new IntelError(
        'INTEL_UPSTREAM_UNAVAILABLE',
        '场外信息暂不可用：' + messageOf(error ?? '上游采集失败'),
        { status: 502, retryAfterSeconds: 30 },
      );
    }

    if (!latest) {
      throw new IntelError('INTEL_STORAGE_ERROR', '场外信息缓存写入失败', { status: 500 });
    }
    return buildResult(resolved, latest, 'miss', result.sourcesStatus ?? latest.sourcesStatus);
  }

  function getRadar(input = {}) {
    assertOpen();
    const limit = input.limit === undefined ? 25 : Number(input.limit);
    if (!Number.isInteger(limit) || limit <= 0 || limit > 100) {
      throw new IntelError('INVALID_LIMIT', 'limit 必须是 1 到 100 的整数', { status: 400 });
    }
    return queryIntel({
      q: 'global',
      category: 'all',
      sentiment: 'all',
      factor: 'all',
      sort: 'heat',
      limit,
      refresh: input.refresh === true || input.refresh === 1 || input.refresh === '1',
    });
  }

  function requestCollect(input = {}) {
    assertOpen();
    const body = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    const targets = resolveCollectTargets({
      query: body.query,
      symbols: body.symbols,
    });
    const result = enqueueTargets(targets, {
      type: 'manual',
      force: true,
    });
    if (!result) {
      throw new IntelError('INVALID_QUERY', '请提供 query 或 symbols', { status: 400 });
    }
    return {
      job: result.job,
      merged: result.merged,
      queued: result.queued,
      entry: result.entry,
    };
  }

  function prewarm() {
    assertOpen();
    const targets = PREWARM_SYMBOLS
      .map((symbol) => symbolTarget(symbol))
      .filter((target) => !cacheFresh(store.getQueryCache(target.key)));
    if (targets.length === 0) {
      return { job: null, merged: false, queued: false, cached: true };
    }
    const result = enqueueTargets(targets, {
      type: 'startup',
      force: false,
    });
    return {
      job: result?.job ?? null,
      merged: result?.merged ?? false,
      queued: result?.queued ?? false,
      entry: result?.entry ?? null,
    };
  }

  function getStatus() {
    const storage = store.getStorageStats();
    const total = stats.hits + stats.misses;
    return {
      sources,
      factors: factorCatalog,
      sentimentDistribution: storage.sentimentDistribution,
      storage: {
        engine: 'SQLite',
        persistent,
        totalItems: storage.totalItems,
        totalQueries: storage.totalQueries,
        totalJobs: storage.totalJobs,
        byCategory: storage.byCategory,
      },
      cache: {
        ttlSeconds,
        hits: stats.hits,
        misses: stats.misses,
        hitRate: total === 0 ? 0 : round4(stats.hits / total),
      },
      scheduler: {
        enabled: schedulerStarted,
        intervalSeconds,
        nextRunAt,
        isRunning: active !== null,
      },
      lastSuccessAt,
      observedAt: nowIso(),
    };
  }

  function listJobs(limit = 20) {
    const safeLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 200) : 20;
    return {
      items: store.listJobs({ limit: safeLimit }),
      total: store.countJobs(),
    };
  }

  async function whenIdle() {
    for (;;) {
      if (active) {
        await active.done.catch(() => undefined);
        continue;
      }
      if (!closed && pending) {
        drainPending();
        continue;
      }
      return;
    }
  }

  function scheduleNext() {
    if (closed) {
      return;
    }
    const intervalMs = intervalSeconds * 1000;
    nextRunAt = toIso(nowMs() + intervalMs);
    timer = setTimeout(() => {
      timer = null;
      nextRunAt = null;
      if (closed) {
        return;
      }
      const run = async () => {
        if (active || pending) {
          return;
        }
        const stale = CORE_STOCKS
          .map((stock) => symbolTarget(stock.symbol))
          .filter((target) => !cacheFresh(store.getQueryCache(target.key)));
        if (stale.length === 0) {
          return;
        }
        const result = enqueueTargets(stale, {
          type: 'scheduled',
          force: false,
        });
        if (result) {
          await result.entry.done;
        }
      };
      run()
        .catch((error) => logger.error?.('[qinghe-intel] 定时采集失败:', error?.message ?? error))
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
      try {
        finishEntry(abandoned, {
          status: 'failed',
          successCount: 0,
          failureCount: abandoned.targets.length,
          itemCount: 0,
          newCount: 0,
          error: 'PROCESS_SHUTDOWN: 服务关闭前排队任务未开始',
          results: abandoned.targets.map((target) => ({
            key: target.key,
            ok: false,
            error: 'PROCESS_SHUTDOWN',
          })),
        });
      } catch (error) {
        logger.error?.('[qinghe-intel] 关闭排队任务失败:', error?.message ?? error);
      }
      abandoned.resolveDone(abandoned.job);
    }
    const running = active;
    if (running) {
      await running.done.catch(() => undefined);
    }
    store.close();
  }

  return {
    config: {
      dbPath,
      persistent,
      ttlSeconds,
      intervalSeconds,
    },
    providerInfo: provider.providerInfo ?? { id: 'intel', name: '场外信息' },
    sources,
    store,
    queryIntel,
    getRadar,
    requestCollect,
    prewarm,
    getStatus,
    listJobs,
    whenIdle,
    startScheduler,
    stopScheduler,
    close,
    isClosed: () => closed,
  };
}

/**
 * 默认工厂：动态加载真实 provider 与 cleaner，避免 demo 路径或旧测试提前加载网络模块。
 * provider 模块由 live-provider 并行实现；测试请注入 options.provider。
 */
export async function createDefaultIntelService(options = {}) {
  let cleaner = options.cleaner;
  if (!cleaner) {
    const module = await import('./cleaner.js');
    cleaner = module.default ?? module;
  }
  let provider = options.provider;
  if (!provider) {
    const module = await import('../providers/intel.js');
    const factory = module.createIntelProvider ?? module.default?.createIntelProvider ?? module.default;
    if (typeof factory !== 'function') {
      throw new Error('backend/providers/intel.js 未导出 createIntelProvider');
    }
    provider = await factory(options.providerOptions ?? {});
  }
  let sentiment = options.sentiment;
  if (!sentiment) {
    try {
      sentiment = await import('./sentiment.js');
    } catch (error) {
      if (error?.code !== 'ERR_MODULE_NOT_FOUND') {
        throw error;
      }
    }
  }
  return createIntelService({ ...options, provider, cleaner, sentiment });
}

export { CORE_STOCKS, resolveQuery };
export default createIntelService;
