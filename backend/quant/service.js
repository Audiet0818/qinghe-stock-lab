/**
 * 量化看板服务：完整 320 根前复权日线 + 指标/信号 + 指数对比 + 资金流 + 分时。
 *
 * 设计要点（QUANT-SPEC）：
 *   - 指标/信号永远在完整日线上计算，再统一切到可见窗口，保证窗口头部预热正确。
 *   - 日线/指数/资金流 30s、分时 15s 内存 TTL；失败短负缓存 5s；按 symbol 隔离。
 *   - 同一资源 key 的并发请求共享一个 in-flight Promise；等待超过 maxWaitMs 才返回 429 QUANT_BUSY。
 *   - 指数与资金流是可降级源：失败/超时不拖垮主 K 线；日线与分时失败映射为 502/504。
 *   - 不使用旧 live SQLite store，不把抓取时间伪装成行情时间；fetchedAt 由服务在组装响应时生成。
 */
import { QUANT_STOCKS, createQuantProvider } from './provider.js';
import { calculateIndicators, detectSignals, sliceIndicators } from './indicators.js';

/** 各周期可见 K 线数量；1W=5 等严格按契约，不做其它别名。 */
export const QUANT_RANGE_BARS = Object.freeze({ '1W': 5, '1M': 22, '3M': 66, '1Y': 252 });
/** 量化模块仅支持的 8 支真实 A 股（与 provider 的 QUANT_STOCKS 单一来源）。 */
export const QUANT_SYMBOLS = Object.freeze(QUANT_STOCKS.map((stock) => stock.symbol));

const DEFAULT_RANGE = '3M';
const WARMUP_BARS = 320;
const BENCHMARK_SYMBOL = '000001';
const BENCHMARK_NAME = '上证指数';
const DAILY_PROVIDER = 'tencent';
const BENCHMARK_PROVIDER = 'tencent';
const FUND_FLOW_PROVIDER = 'eastmoney';
const INTRADAY_PROVIDER = 'tencent';
const RANGE_HINT = '请选择 1W、1M、3M 或 1Y';
const INTERNAL_BUSY_CODE = 'QUANT_BUSY';

const DEFAULT_TTLS = Object.freeze({
  daily: 30_000,
  benchmark: 30_000,
  fundFlow: 30_000,
  intraday: 15_000,
  negative: 5_000,
  maxWait: 8_000,
});

/** 量化层统一错误：带 HTTP 状态、稳定错误码与可选 Retry-After。 */
export class QuantError extends Error {
  constructor(code, message, { status = 500, cause, retryAfterSeconds } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'QuantError';
    this.code = code;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }

  toJSON() {
    const payload = { error: { code: this.code, message: this.message } };
    if (Number.isInteger(this.retryAfterSeconds)) {
      payload.error.retryAfterSeconds = this.retryAfterSeconds;
    }
    return payload;
  }
}

export function isQuantError(value) {
  return value instanceof QuantError;
}

// ---------------------------------------------------------------------------
// 错误映射与参数校验
// ---------------------------------------------------------------------------

function isAbortLike(error) {
  if (!error || typeof error !== 'object') return false;
  return error.name === 'AbortError' || error.code === 'ABORT_ERR' || error.code === 'PROVIDER_ABORTED';
}

function abortedError(cause) {
  return new QuantError('QUANT_ABORTED', '请求已取消', { status: 499, cause });
}

function busyError() {
  return new QuantError(INTERNAL_BUSY_CODE, '量化数据正在加载，请稍后重试', {
    status: 429,
    retryAfterSeconds: 1,
  });
}

/** 把 provider 的鸭子类型错误映射为稳定的 HTTP 语义；已是 QuantError 则原样返回。 */
function mapUpstreamError(error) {
  if (isQuantError(error)) return error;
  const code = error && typeof error === 'object' ? error.code : undefined;
  if (code === 'PROVIDER_UNKNOWN_SYMBOL') {
    return new QuantError('INVALID_SYMBOL', '不支持的股票代码', { status: 400, cause: error });
  }
  if (isAbortLike(error)) return abortedError(error);
  const name = error && typeof error === 'object' ? error.name : undefined;
  const message = error && typeof error === 'object' && typeof error.message === 'string' ? error.message : '';
  const isProviderCode = typeof code === 'string' && code.startsWith('PROVIDER_');
  const timedOut =
    code === 'PROVIDER_TIMEOUT' ||
    code === 'ETIMEDOUT' ||
    code === 'TIMEOUT' ||
    name === 'TimeoutError' ||
    (!isProviderCode && /timeout|timed out|超时/i.test(message));
  if (timedOut) {
    return new QuantError('QUANT_UPSTREAM_TIMEOUT', '量化数据源响应超时，请稍后重试', { status: 504, cause: error });
  }
  return new QuantError('QUANT_UPSTREAM_UNAVAILABLE', '量化数据暂不可用，请稍后重试', { status: 502, cause: error });
}

function validateSymbol(symbol) {
  const code =
    typeof symbol === 'string'
      ? symbol
      : typeof symbol === 'number' && Number.isFinite(symbol)
        ? String(symbol)
        : '';
  if (!code || !QUANT_SYMBOLS.includes(code)) {
    throw new QuantError('INVALID_SYMBOL', code ? `不支持的股票代码：${code}` : '股票代码不合法', { status: 400 });
  }
  return code;
}

function validateRange(range) {
  if (range === undefined) return DEFAULT_RANGE;
  if (typeof range !== 'string' || !Object.prototype.hasOwnProperty.call(QUANT_RANGE_BARS, range)) {
    throw new QuantError('INVALID_RANGE', RANGE_HINT, { status: 400 });
  }
  return range;
}

function readSignal(options) {
  if (!options || typeof options !== 'object') return null;
  if (typeof options.aborted === 'boolean' && typeof options.addEventListener === 'function') return options;
  if (options.signal !== undefined && options.signal !== null) return options.signal;
  return null;
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw abortedError(signal.reason);
}

// ---------------------------------------------------------------------------
// 数值/选项辅助
// ---------------------------------------------------------------------------

function normalizeNow(rawNow) {
  if (typeof rawNow === 'function') {
    return () => {
      try {
        const value = rawNow();
        const ms = value instanceof Date ? value.getTime() : Number(value);
        return Number.isFinite(ms) ? ms : Date.now();
      } catch {
        return Date.now();
      }
    };
  }
  if (rawNow instanceof Date && Number.isFinite(rawNow.getTime())) {
    const fixed = rawNow.getTime();
    return () => fixed;
  }
  if (typeof rawNow === 'number' && Number.isFinite(rawNow)) {
    const fixed = rawNow;
    return () => fixed;
  }
  return () => Date.now();
}

function numberOption(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** 可注入的等待原语：在同一个 deadline 内等待 Promise，超时返回 pending 而不是直接抛错。 */
function waitForOutcome(promise, deadline, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortedError(signal.reason));
      return;
    }
    let settled = false;
    let timer = null;
    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      signal?.removeEventListener?.('abort', onAbort);
    };
    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(outcome);
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    function onAbort() {
      fail(abortedError(signal?.reason));
    }
    const remaining = Math.max(0, deadline - Date.now());
    timer = setTimeout(() => finish({ status: 'pending' }), remaining);
    signal?.addEventListener?.('abort', onAbort, { once: true });
    promise.then(
      (value) => finish({ status: 'fulfilled', value }),
      (reason) => finish({ status: 'rejected', reason }),
    );
  });
}

// ---------------------------------------------------------------------------
// 响应构造纯函数
// ---------------------------------------------------------------------------

function emptyBenchmark() {
  return { symbol: BENCHMARK_SYMBOL, name: BENCHMARK_NAME, points: [] };
}

/**
 * 指数对比：只在可见窗口内找共同交易日；首个共同交易日 stock/index 均归零，relative=stock-index。
 * 不做四舍五入，保留完整精度并保证 relative 恒等于两者之差。
 */
function buildBenchmark(payload, visibleCandles) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.candles)) {
    return { benchmark: emptyBenchmark(), available: false };
  }
  const symbol = typeof payload.symbol === 'string' && payload.symbol ? payload.symbol : BENCHMARK_SYMBOL;
  const name = typeof payload.name === 'string' && payload.name ? payload.name : BENCHMARK_NAME;
  const indexCloseByDate = new Map();
  for (const row of payload.candles) {
    if (!row || typeof row !== 'object' || typeof row.date !== 'string') continue;
    const close = row.close;
    if (typeof close === 'number' && Number.isFinite(close) && close > 0 && !indexCloseByDate.has(row.date)) {
      indexCloseByDate.set(row.date, close);
    }
  }
  const common = [];
  for (const candle of visibleCandles) {
    if (!candle || typeof candle !== 'object' || typeof candle.date !== 'string') continue;
    const indexClose = indexCloseByDate.get(candle.date);
    if (indexClose === undefined) continue;
    if (typeof candle.close !== 'number' || !Number.isFinite(candle.close) || candle.close <= 0) continue;
    common.push({ date: candle.date, stockClose: candle.close, indexClose });
  }
  if (common.length === 0) {
    return { benchmark: { symbol, name, points: [] }, available: true };
  }
  const baseStock = common[0].stockClose;
  const baseIndex = common[0].indexClose;
  const points = common.map((row) => {
    const stock = (row.stockClose / baseStock - 1) * 100;
    const index = (row.indexClose / baseIndex - 1) * 100;
    return {
      date: row.date,
      stock: stock === 0 ? 0 : stock,
      index: index === 0 ? 0 : index,
      relative: stock === 0 && index === 0 ? 0 : stock - index,
    };
  });
  return { benchmark: { symbol, name, points }, available: true };
}

function finiteOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** 资金流：成功时只保留可见交易日；缺失值保持 null（绝不转 0），provider 恒为 eastmoney。 */
function buildFundFlow(payload, visibleCandles) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.points)) {
    return { fundFlow: { provider: FUND_FLOW_PROVIDER, status: 'unavailable', points: [] }, available: false };
  }
  const byDate = new Map();
  for (const row of payload.points) {
    if (!row || typeof row !== 'object' || typeof row.date !== 'string') continue;
    if (!byDate.has(row.date)) byDate.set(row.date, row);
  }
  const points = [];
  for (const candle of visibleCandles) {
    if (!candle || typeof candle !== 'object') continue;
    const row = byDate.get(candle.date);
    if (!row) continue;
    points.push({
      date: candle.date,
      mainNet: finiteOrNull(row.mainNet),
      smallNet: finiteOrNull(row.smallNet),
      mediumNet: finiteOrNull(row.mediumNet),
      largeNet: finiteOrNull(row.largeNet),
      superLargeNet: finiteOrNull(row.superLargeNet),
    });
  }
  if (points.length === 0) {
    // 来源抓取有效，但可见窗口内没有资金流行：对客户端诚实标记 unavailable；
    // available 仍为 true，让 metadata.cache 如实保留来源缓存状态（miss/hit），不冒充 unavailable。
    return {
      fundFlow: { provider: FUND_FLOW_PROVIDER, status: 'unavailable', points: [] },
      available: true,
    };
  }
  return { fundFlow: { provider: FUND_FLOW_PROVIDER, status: 'ok', points }, available: true };
}

function assertDailyPayload(payload) {
  if (
    !payload ||
    typeof payload !== 'object' ||
    !payload.stock ||
    typeof payload.stock !== 'object' ||
    !Array.isArray(payload.candles) ||
    payload.candles.length === 0
  ) {
    throw new QuantError('QUANT_UPSTREAM_UNAVAILABLE', '量化日线数据暂不可用', { status: 502 });
  }
  return payload;
}

function assertIntradayPayload(payload) {
  if (
    !payload ||
    typeof payload !== 'object' ||
    !payload.stock ||
    typeof payload.stock !== 'object' ||
    !Array.isArray(payload.points) ||
    payload.points.length === 0
  ) {
    throw new QuantError('QUANT_UPSTREAM_UNAVAILABLE', '量化分时数据暂不可用', { status: 502 });
  }
  return payload;
}

// ---------------------------------------------------------------------------
// 服务工厂
// ---------------------------------------------------------------------------

/**
 * createQuantService(providerOrOptions?, extraOptions?)
 * 支持 createQuantService({ provider, now, maxWaitMs, ... }) 或 createQuantService(fakeProvider, { now })。
 * 不传 provider 时用 createQuantProvider 构造真实 provider；fetch 可注入以便离线测试。
 * 可调选项：ttlMs（统一基础 TTL）/dailyTtlMs/benchmarkTtlMs/fundFlowTtlMs/intradayTtlMs/negativeTtlMs/maxWaitMs。
 */
export function createQuantService(providerOrOptions = {}, extraOptions = {}) {
  let options;
  if (providerOrOptions && typeof providerOrOptions === 'object' && typeof providerOrOptions.fetchDaily === 'function') {
    options = { ...(extraOptions && typeof extraOptions === 'object' ? extraOptions : {}), provider: providerOrOptions };
  } else {
    options = {
      ...(providerOrOptions && typeof providerOrOptions === 'object' ? providerOrOptions : {}),
      ...(extraOptions && typeof extraOptions === 'object' ? extraOptions : {}),
    };
  }

  let provider = options.provider ?? options.quantProvider ?? null;
  if (!provider) {
    const providerOptions = { ...(options.providerOptions && typeof options.providerOptions === 'object' ? options.providerOptions : {}) };
    if (options.fetch !== undefined) providerOptions.fetch = options.fetch;
    if (options.providerFetch !== undefined) providerOptions.fetch = options.providerFetch;
    if (options.providerTimeoutMs !== undefined) providerOptions.timeoutMs = options.providerTimeoutMs;
    if (options.providerRetries !== undefined) providerOptions.retries = options.providerRetries;
    if (options.now !== undefined) providerOptions.now = options.now;
    provider = createQuantProvider(providerOptions);
  }

  const nowMs = normalizeNow(options.now);
  const ttlConfig = options.ttl && typeof options.ttl === 'object' ? options.ttl : {};
  const baseTtl = numberOption(options.ttlMs ?? options.cacheTtlMs, undefined);
  const dailyTtlMs = numberOption(options.dailyTtlMs, numberOption(ttlConfig.daily, baseTtl ?? DEFAULT_TTLS.daily));
  const benchmarkTtlMs = numberOption(options.benchmarkTtlMs, numberOption(ttlConfig.benchmark, baseTtl ?? DEFAULT_TTLS.benchmark));
  const fundFlowTtlMs = numberOption(
    options.fundFlowTtlMs ?? options.fundflowTtlMs,
    numberOption(ttlConfig.fundFlow, baseTtl ?? DEFAULT_TTLS.fundFlow),
  );
  const intradayTtlMs = numberOption(options.intradayTtlMs, numberOption(ttlConfig.intraday, baseTtl ?? DEFAULT_TTLS.intraday));
  const negativeTtlMs = numberOption(
    options.negativeTtlMs ?? options.failureTtlMs ?? options.negativeCacheTtlMs,
    numberOption(ttlConfig.negative, DEFAULT_TTLS.negative),
  );
  const maxWaitMs = numberOption(options.maxWaitMs ?? options.busyTimeoutMs ?? options.waitTimeoutMs, DEFAULT_TTLS.maxWait);

  const dailyEntries = new Map();
  const benchmarkEntries = new Map();
  const fundFlowEntries = new Map();
  const intradayEntries = new Map();
  let epoch = 0;

  function isoFetchedAt() {
    return new Date(nowMs()).toISOString();
  }

  /**
   * TTL + 单飞 + 短负缓存。返回 { promise, state }；state 用于 metadata.cache（hit/miss）。
   * 第一个调用者发起请求得到 miss；后续复用 fresh 值或加入 in-flight 的调用者得到 hit。
   */
  function loadCached(cache, key, ttlMs, fetcher) {
    const current = nowMs();
    const existing = cache.get(key);
    if (existing) {
      if (existing.kind === 'pending') {
        return { promise: existing.promise, state: 'hit' };
      }
      if (existing.expiresAt > current) {
        if (existing.kind === 'error') {
          // 负缓存命中会在多个调用点同时创建被拒绝的 Promise：立刻挂上空 catch，
          // 避免日线先失败时，尚未被等待的指数/资金流 Promise 成为 unhandledRejection。
          const rejected = Promise.reject(existing.error);
          rejected.catch(() => {});
          return { promise: rejected, state: 'negative' };
        }
        return { promise: Promise.resolve(existing.value), state: 'hit' };
      }
      cache.delete(key);
    }

    const startedEpoch = epoch;
    const entry = { kind: 'pending', promise: null };
    const promise = Promise.resolve()
      .then(() => fetcher())
      .then(
        (value) => {
          if (epoch === startedEpoch) {
            cache.set(key, { kind: 'value', value, expiresAt: nowMs() + ttlMs });
          }
          return value;
        },
        (error) => {
          if (epoch === startedEpoch) {
            if (isAbortLike(error)) cache.delete(key);
            else cache.set(key, { kind: 'error', error, expiresAt: nowMs() + negativeTtlMs });
          }
          throw error;
        },
      );
    entry.promise = promise;
    // 所有等待者都可能因超时/取消离开；底层请求仍须安全落缓存，不能成为未处理拒绝。
    promise.catch(() => {});
    cache.set(key, entry);
    return { promise, state: 'miss' };
  }

  function fetchDailySafely(code) {
    return Promise.resolve()
      .then(() => provider.fetchDaily(code))
      .then(assertDailyPayload);
  }

  function fetchBenchmarkSafely() {
    return Promise.resolve().then(() => provider.fetchBenchmark());
  }

  function fetchFundFlowSafely(code) {
    return Promise.resolve().then(() => provider.fetchFundFlow(code));
  }

  function fetchIntradaySafely(code) {
    return Promise.resolve()
      .then(() => provider.fetchIntraday(code))
      .then(assertIntradayPayload);
  }

  /**
   * 日K/对比/资金流。range 只影响可见窗口截取；指标、信号一律先在完整日线上计算。
   */
  async function getQuant(symbol, range, requestOptions = {}) {
    const code = validateSymbol(symbol);
    const normalizedRange = validateRange(range);
    const signal = readSignal(requestOptions);
    throwIfAborted(signal);
    const deadline = Date.now() + maxWaitMs;

    // 三个上游同时发出，共享同一个等待预算。日线失败快速抛出，不等待可降级源。
    const dailyLoad = loadCached(dailyEntries, code, dailyTtlMs, () => fetchDailySafely(code));
    const benchmarkLoad = loadCached(benchmarkEntries, BENCHMARK_SYMBOL, benchmarkTtlMs, () => fetchBenchmarkSafely());
    const fundFlowLoad = loadCached(fundFlowEntries, code, fundFlowTtlMs, () => fetchFundFlowSafely(code));

    const dailyOutcome = await waitForOutcome(dailyLoad.promise, deadline, signal);
    if (dailyOutcome.status === 'pending') throw busyError();
    if (dailyOutcome.status === 'rejected') throw mapUpstreamError(dailyOutcome.reason);
    const daily = dailyOutcome.value;

    let benchOutcome;
    let fundOutcome;
    try {
      [benchOutcome, fundOutcome] = await Promise.all([
        waitForOutcome(benchmarkLoad.promise, deadline, signal),
        waitForOutcome(fundFlowLoad.promise, deadline, signal),
      ]);
    } catch (error) {
      throw mapUpstreamError(error);
    }

    let computed;
    try {
      const fullCandles = daily.candles;
      const fullIndicators = calculateIndicators(fullCandles);
      const fullSignals = detectSignals(fullCandles, { symbol: code });
      const bars = QUANT_RANGE_BARS[normalizedRange];
      const visibleCount = Math.min(bars, fullCandles.length);
      const candles = fullCandles.slice(-visibleCount);
      const indicators = sliceIndicators(fullIndicators, visibleCount);
      const visibleDates = new Set(candles.map((candle) => candle.date));
      // 信号是在完整历史上识别的（含窗口前 5 日均量/前收），然后只保留可见日期。
      const signals = fullSignals.filter((item) => visibleDates.has(item.date));
      const benchmarkResult =
        benchOutcome.status === 'fulfilled'
          ? buildBenchmark(benchOutcome.value, candles)
          : { benchmark: emptyBenchmark(), available: false };
      const fundFlowResult =
        fundOutcome.status === 'fulfilled'
          ? buildFundFlow(fundOutcome.value, candles)
          : { fundFlow: { provider: FUND_FLOW_PROVIDER, status: 'unavailable', points: [] }, available: false };
      const benchmarkState = benchmarkResult.available ? benchmarkLoad.state : 'unavailable';
      const fundFlowState = fundFlowResult.available ? fundFlowLoad.state : 'unavailable';
      // 元数据来源跟随本次实际返回的源，不再写死 tencent；provider 缺失时回落首选源。
      const dailyProvider = typeof daily.provider === 'string' && daily.provider ? daily.provider : DAILY_PROVIDER;
      const benchmarkProvider =
        benchOutcome.status === 'fulfilled' && typeof benchOutcome.value?.provider === 'string' && benchOutcome.value.provider
          ? benchOutcome.value.provider
          : BENCHMARK_PROVIDER;
      computed = {
        symbol: code,
        stock: daily.stock,
        range: normalizedRange,
        adjustment: 'qfq',
        asOf: daily.asOf ?? null,
        fetchedAt: isoFetchedAt(),
        candles,
        indicators,
        signals,
        benchmark: benchmarkResult.benchmark,
        fundFlow: fundFlowResult.fundFlow,
        metadata: {
          dailyProvider,
          benchmarkProvider,
          volumeUnit: 'lots',
          priceUnit: 'CNY',
          cache: {
            daily: dailyLoad.state,
            benchmark: benchmarkState,
            fundFlow: fundFlowState,
          },
          warmupBars: WARMUP_BARS,
        },
      };
    } catch (error) {
      // 上游日线不合法（例如 OHLC/volume 非法）时由指标校验抛出，同样属于上游数据不可用。
      throw mapUpstreamError(error);
    }
    return computed;
  }

  /** 分时：15s TTL + 单飞 + 5s 负缓存；date 原样透传 provider（YYYY-MM-DD 业务日）。 */
  async function getIntraday(symbol, requestOptions = {}) {
    const code = validateSymbol(symbol);
    const signal = readSignal(requestOptions);
    throwIfAborted(signal);
    const deadline = Date.now() + maxWaitMs;

    const intradayLoad = loadCached(intradayEntries, code, intradayTtlMs, () => fetchIntradaySafely(code));
    const outcome = await waitForOutcome(intradayLoad.promise, deadline, signal);
    if (outcome.status === 'pending') throw busyError();
    if (outcome.status === 'rejected') throw mapUpstreamError(outcome.reason);
    const payload = outcome.value;
    return {
      symbol: code,
      stock: payload.stock,
      date: typeof payload.date === 'string' ? payload.date : '',
      previousClose: typeof payload.previousClose === 'number' && Number.isFinite(payload.previousClose) ? payload.previousClose : null,
      points: payload.points.map((point) => ({ ...point })),
      asOf: payload.asOf ?? null,
      fetchedAt: isoFetchedAt(),
      metadata: {
        provider: INTRADAY_PROVIDER,
        volumeUnit: 'lots',
        amountUnit: 'CNY',
        cache: { intraday: intradayLoad.state },
      },
    };
  }

  /** 清空内存缓存，使在途结果不再回填；服务仍可继续使用（下次请求重新拉取）。 */
  async function close() {
    epoch += 1;
    dailyEntries.clear();
    benchmarkEntries.clear();
    fundFlowEntries.clear();
    intradayEntries.clear();
  }

  return { getQuant, getIntraday, close };
}

/** 默认量化服务：真实 provider（腾讯日线/分时/指数 + 东财资金流）；可注入 provider/fetch。 */
export function createDefaultQuantService(options = {}) {
  return createQuantService(options);
}

export default {
  QuantError,
  isQuantError,
  QUANT_RANGE_BARS,
  QUANT_SYMBOLS,
  createQuantService,
  createDefaultQuantService,
};
