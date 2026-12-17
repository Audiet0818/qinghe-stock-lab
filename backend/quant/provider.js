/**
 * 青禾行情 · 阶段3 量化数据 Provider
 *
 * 数据源（2026-12-17 实测）：
 *   日线  https://proxy.finance.qq.com/ifzqgtimg/appstock/app/fqkline/get?param=sh600519,day,,,320,qfq
 *         行 [date, open, close, high, low, volume(手)]；尾部分红对象等非 OHLC 元素忽略，仅取 row[0..5]。
 *         股票必须使用非空 qfqday（前复权）；day 回退仅限上证指数 sh000001，绝不给股票贴假 qfq。
 *   分时  https://proxy.finance.qq.com/ifzqgtimg/appstock/app/minute/query?code=sh600519
 *         行 "HHmm price cumulativeVolume(手) cumulativeAmount(元)"；昨收取 qt[code][4]。
 *   指数  ...fqkline/get?param=sh000001,day,,,320,qfq；真实响应键为 day（无 qfqday），名称固定上证指数。
 *   资金  https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?lmt=320&klt=101&secid=1.600519&...
 *         行 date,mainNet,smallNet,mediumNet,largeNet,superLargeNet,...；金额元，缺失记 '-'（转 null，不转 0）。
 *
 * 对外单位：价格元（前复权）、成交量手、成交额元；量不做 ×100 换算。
 * 所有上游异常统一为 QuantProviderError（code / retryable / status / cause），不向上抛 HTML 或堆栈。
 */
import { listStocks } from '../data/stocks.js';

const HISTORY_URL = 'https://proxy.finance.qq.com/ifzqgtimg/appstock/app/fqkline/get';
const MINUTE_URL = 'https://proxy.finance.qq.com/ifzqgtimg/appstock/app/minute/query';
const FUND_FLOW_URL = 'https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get';

const DEFAULT_TIMEOUT_MS = 6000;
const DEFAULT_RETRIES = 1;
export const DAILY_BARS = 320;
const BENCHMARK_CODE = 'sh000001';
const BENCHMARK_SYMBOL = '000001';
const BENCHMARK_NAME = '上证指数';

const FUND_FLOW_FIELDS1 = 'f1,f2,f3,f7';
const FUND_FLOW_FIELDS2 = 'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63,f64,f65';
const FLOW_KEYS = ['mainNet', 'smallNet', 'mediumNet', 'largeNet', 'superLargeNet'];
const A_SHARE_RE = /^\d{6}$/;
const NUMERIC_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const TENCENT_HEADERS = Object.freeze({
  'User-Agent': USER_AGENT,
  Referer: 'https://gu.qq.com/',
  Accept: 'application/json, text/plain, */*',
});
const EASTMONEY_HEADERS = Object.freeze({
  'User-Agent': USER_AGENT,
  Referer: 'https://quote.eastmoney.com/',
  Accept: 'application/json, text/plain, */*',
});

/** provider 元信息（可选导出，供健康检查/文档展示）。 */
export const providerInfo = Object.freeze({
  id: 'quant',
  daily: 'tencent',
  intraday: 'tencent',
  benchmark: 'tencent',
  fundFlow: 'eastmoney',
});

/** 量化 Provider 统一错误。retryable 表示同一请求可安全重试（超时/网络/429/5xx）。 */
export class QuantProviderError extends Error {
  constructor(code, message, options = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'QuantProviderError';
    this.code = code;
    this.retryable = options.retryable === true;
    this.status = Number.isInteger(options.status) ? options.status : null;
  }
}

/** 跨模块（不依赖 instanceof，兼容测试替身/多副本加载）的量化 Provider 错误判断。 */
export function isQuantProviderError(value) {
  if (value instanceof QuantProviderError) return true;
  return value !== null && typeof value === 'object'
    && value.name === 'QuantProviderError'
    && typeof value.code === 'string';
}

/** 8 支真实 A 股（来自 backend/data/stocks.js 的 6 位 A 股主数据，身份字段与旧接口一致）。 */
export const QUANT_STOCKS = Object.freeze(
  listStocks()
    .filter((item) => A_SHARE_RE.test(item.symbol))
    .map((item) => Object.freeze({
      symbol: item.symbol,
      name: item.name,
      exchange: item.exchange,
      sector: item.sector,
      currency: item.currency,
    })),
);

const STOCK_BY_SYMBOL = new Map(QUANT_STOCKS.map((stock) => [stock.symbol, stock]));

/** 按 6 位代码查量化股票主数据；不存在返回 null（不抛错，便于 service 前置校验）。 */
export function findQuantStock(symbol) {
  const normalized = typeof symbol === 'string' ? symbol.trim().toUpperCase() : '';
  return STOCK_BY_SYMBOL.get(normalized) ?? null;
}

function requireStock(symbol) {
  const stock = findQuantStock(symbol);
  if (!stock) {
    throw new QuantProviderError('PROVIDER_UNKNOWN_SYMBOL', `不支持的股票代码：${String(symbol)}`);
  }
  return stock;
}

/** 交易所 -> 腾讯前缀（sh / sz）。 */
export function tencentCode(stock) {
  return (stock.exchange === 'SSE' ? 'sh' : 'sz') + stock.symbol;
}

/** 交易所 -> 东方财富 secid 前缀（上海 1. / 深圳 0.）。 */
export function eastmoneySecid(stock) {
  return (stock.exchange === 'SSE' ? '1.' : '0.') + stock.symbol;
}

/** 日线/指数 URL（固定 320 根、前复权）。 */
export function buildDailyUrl(code) {
  return `${HISTORY_URL}?param=${code},day,,,${DAILY_BARS},qfq`;
}

/** 分时 URL；code 形如 sh600519。 */
export function buildIntradayUrl(code) {
  return `${MINUTE_URL}?code=${code}`;
}

/** 东财资金流 URL；secid 形如 1.600519 或 0.000001。 */
export function buildFundFlowUrl(secid) {
  return `${FUND_FLOW_URL}?lmt=${DAILY_BARS}&klt=101&secid=${secid}&fields1=${FUND_FLOW_FIELDS1}&fields2=${FUND_FLOW_FIELDS2}`;
}

// ---------------------------------------------------------------------------
// 基础校验/解析工具
// ---------------------------------------------------------------------------

const MIN_YEAR = 1900;
const MAX_YEAR = 2999;

/** 年月日往返校验：拒绝 2026-02-30、2026-99-99 这类非法日历日期。 */
function isValidCalendarDate(year, month, day) {
  if (!Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) return false;
  if (!Number.isInteger(month) || month < 1 || month > 12) return false;
  if (!Number.isInteger(day) || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(2000, 0, 1));
  probe.setUTCFullYear(year, month - 1, day);
  return probe.getUTCFullYear() === year
    && probe.getUTCMonth() === month - 1
    && probe.getUTCDate() === day;
}

/** 严格 YYYY-MM-DD；非法返回 null。 */
function parseIsoDate(raw) {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const year = Number(text.slice(0, 4));
  const month = Number(text.slice(5, 7));
  const day = Number(text.slice(8, 10));
  return isValidCalendarDate(year, month, day) ? text : null;
}

/** YYYYMMDD -> YYYY-MM-DD；非法返回 null。 */
function parseCompactDate(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const text = String(raw).trim();
  if (!/^\d{8}$/.test(text)) return null;
  const year = Number(text.slice(0, 4));
  const month = Number(text.slice(4, 6));
  const day = Number(text.slice(6, 8));
  if (!isValidCalendarDate(year, month, day)) return null;
  return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
}

/** HHmm -> HH:mm；非法返回 null。 */
function parseCompactTime(raw) {
  if (typeof raw !== 'string' || !/^\d{4}$/.test(raw)) return null;
  const hour = Number(raw.slice(0, 2));
  const minute = Number(raw.slice(2, 4));
  if (hour > 23 || minute > 59) return null;
  return `${raw.slice(0, 2)}:${raw.slice(2, 4)}`;
}

/** 腾讯 14 位时间戳 YYYYMMDDHHmmss -> ISO 8601（北京时间 +08:00）；非法返回 null。 */
export function parseTencentTimestamp(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const text = String(raw).trim();
  if (!/^\d{14}$/.test(text)) return null;
  const year = Number(text.slice(0, 4));
  const month = Number(text.slice(4, 6));
  const day = Number(text.slice(6, 8));
  const hour = Number(text.slice(8, 10));
  const minute = Number(text.slice(10, 12));
  const second = Number(text.slice(12, 14));
  if (!isValidCalendarDate(year, month, day)) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}T${text.slice(8, 10)}:${text.slice(10, 12)}:${text.slice(12, 14)}+08:00`;
}

/** 严格十进制数字：仅接受 number 或十进制数字字符串；''、'-'、'NaN'、null 一律 null。 */
function toFiniteNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (text === '' || !NUMERIC_RE.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

function isZeroStatus(status) {
  return status === 0 || status === '0';
}

/** 上游显式返回非 0 业务状态码时视为坏响应；未提供状态字段时交给后续结构校验。 */
function assertUpstreamStatus(status, label) {
  if (status === undefined || status === null) return;
  if (!isZeroStatus(status)) {
    throw new QuantProviderError('PROVIDER_BAD_RESPONSE', `${label}返回错误码 ${String(status)}`);
  }
}

// ---------------------------------------------------------------------------
// 日线 / 指数解析
// ---------------------------------------------------------------------------

/** 解析并校验一根 K 线；任何结构/数值/OHLC 约束不满足返回 null（由调用方跳过）。 */
function parseCandleRow(row) {
  if (!Array.isArray(row) || row.length < 6) return null;
  const date = parseIsoDate(row[0]);
  if (date === null) return null;
  const open = toFiniteNumber(row[1]);
  const close = toFiniteNumber(row[2]);
  const high = toFiniteNumber(row[3]);
  const low = toFiniteNumber(row[4]);
  const volume = toFiniteNumber(row[5]);
  if (open === null || close === null || high === null || low === null || volume === null) return null;
  // OHLC 非负、close>0、volume>=0；high 是 {open,close,low} 的上界、low 是下界。
  if (open < 0 || close <= 0 || high < 0 || low < 0 || volume < 0) return null;
  if (high < Math.max(open, close, low)) return null;
  if (low > Math.min(open, close, high)) return null;
  return { date, open, high, low, close, volume };
}

/**
 * 解析腾讯 fqkline 日线响应。
 * - 股票：必须使用非空 qfqday（前复权）；qfqday 缺失/为空/类型错误时抛错，绝不以未复权 day 冒充 qfq。
 * - 上证指数（sh000001）：真实响应只有 day，允许 qfqday 缺失或为空时回退 day。
 * 跳过非法行，按日期升序去重（重复日期后者覆盖前者），最多保留最近 320 根。
 * 返回 { candles, asOf }；asOf 只来自真实行情时间 qt[code][30]，缺失/非法时为 null，不伪造收盘时间。
 * 无有效 K 线抛 PROVIDER_EMPTY_DATA；qfqday 缺失或结构异常抛 PROVIDER_BAD_RESPONSE。
 */
export function parseDailyPayload(payload, code) {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new QuantProviderError('PROVIDER_BAD_RESPONSE', '日线响应不是有效对象');
  }
  assertUpstreamStatus(payload.code, '上游日线');
  const node = payload.data && typeof payload.data === 'object' ? payload.data[code] : null;
  if (!node || typeof node !== 'object' || Array.isArray(node)) {
    throw new QuantProviderError('PROVIDER_BAD_RESPONSE', `日线响应缺少 ${code} 数据`);
  }
  const qfqday = Array.isArray(node.qfqday) ? node.qfqday : null;
  const day = Array.isArray(node.day) ? node.day : null;

  let rows;
  if (code === BENCHMARK_CODE) {
    // 指数真实响应只有 day（无 qfqday）：允许回退；有非空 qfqday 时仍优先。
    if (qfqday === null && day === null) {
      throw new QuantProviderError('PROVIDER_BAD_RESPONSE', `指数日线响应缺少 ${code} 的 day 数组`);
    }
    rows = qfqday !== null && qfqday.length > 0 ? qfqday : (day ?? []);
  } else {
    // 股票只认前复权 qfqday：缺失或为空时不能回退未复权 day，否则会把未复权价标成 qfq。
    if (qfqday === null) {
      throw new QuantProviderError('PROVIDER_BAD_RESPONSE', `股票日线响应缺少 ${code} 的 qfqday 数组（不回退未复权 day）`);
    }
    if (qfqday.length === 0) {
      throw new QuantProviderError('PROVIDER_EMPTY_DATA', `${code} 的 qfqday 为空（不回退未复权 day）`);
    }
    rows = qfqday;
  }
  if (rows.length === 0) {
    throw new QuantProviderError('PROVIDER_EMPTY_DATA', `${code} 没有可用日线`);
  }

  const byDate = new Map();
  for (const row of rows) {
    const candle = parseCandleRow(row);
    if (candle) byDate.set(candle.date, candle);
  }
  let candles = [...byDate.values()].sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0));
  if (candles.length === 0) {
    throw new QuantProviderError('PROVIDER_EMPTY_DATA', `${code} 没有通过校验的日线`);
  }
  if (candles.length > DAILY_BARS) candles = candles.slice(-DAILY_BARS);

  const quote = node.qt && typeof node.qt === 'object' && Array.isArray(node.qt[code]) ? node.qt[code] : null;
  const quoteTime = quote ? parseTencentTimestamp(quote[30]) : null;
  // asOf 只采用真实行情时间 qt[code][30]（ISO+08:00）；缺失/非法时为 null，不能用收盘时间伪造来源时间。
  const asOf = quoteTime ?? null;
  return { candles, asOf };
}

// ---------------------------------------------------------------------------
// 分时解析
// ---------------------------------------------------------------------------

/** 解析一行分时 "HHmm price cumulativeVolume cumulativeAmount"；非法返回 null。 */
function parseMinuteRow(row) {
  if (typeof row !== 'string') return null;
  const parts = row.trim().split(/\s+/);
  if (parts.length < 4) return null;
  const time = parseCompactTime(parts[0]);
  if (time === null) return null;
  const price = toFiniteNumber(parts[1]);
  const cumulativeVolume = toFiniteNumber(parts[2]);
  const cumulativeAmount = toFiniteNumber(parts[3]);
  if (price === null || cumulativeVolume === null || cumulativeAmount === null) return null;
  if (price <= 0 || cumulativeVolume < 0 || cumulativeAmount < 0) return null;
  return { time, price, cumulativeVolume, cumulativeAmount };
}

/**
 * 解析腾讯分时响应。
 * 行按时间升序去重（重复时间后者覆盖前者）；volume/amount 为相邻累计增量（首条=首条累计，
 * 累计回落时增量取 0）；averagePrice 为当日累计成交均价 = cumulativeAmount / (cumulativeVolume * 100)，
 * 即用该条累计量额计算，累计量为 0 时 null。
 * 返回 { date, previousClose, points, asOf }。
 */
export function parseIntradayPayload(payload, code) {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new QuantProviderError('PROVIDER_BAD_RESPONSE', '分时响应不是有效对象');
  }
  assertUpstreamStatus(payload.code, '上游分时');
  const node = payload.data && typeof payload.data === 'object' ? payload.data[code] : null;
  if (!node || typeof node !== 'object' || Array.isArray(node)) {
    throw new QuantProviderError('PROVIDER_BAD_RESPONSE', `分时响应缺少 ${code} 数据`);
  }
  const inner = node.data;
  if (!inner || typeof inner !== 'object' || Array.isArray(inner)) {
    throw new QuantProviderError('PROVIDER_BAD_RESPONSE', `分时响应缺少 ${code} 的 data 节点`);
  }
  const date = parseCompactDate(inner.date);
  if (date === null) {
    throw new QuantProviderError('PROVIDER_BAD_RESPONSE', `分时响应日期非法：${String(inner.date)}`);
  }
  if (!Array.isArray(inner.data)) {
    throw new QuantProviderError('PROVIDER_BAD_RESPONSE', `分时响应缺少 ${code} 的逐分钟数组`);
  }
  if (inner.data.length === 0) {
    throw new QuantProviderError('PROVIDER_EMPTY_DATA', `${code} 没有分时数据`);
  }

  const quote = node.qt && typeof node.qt === 'object' && Array.isArray(node.qt[code]) ? node.qt[code] : null;
  const previousClose = quote ? toFiniteNumber(quote[4]) : null;
  if (previousClose === null || previousClose <= 0) {
    throw new QuantProviderError('PROVIDER_BAD_RESPONSE', `${code} 分时响应缺少有效昨收`);
  }

  const byTime = new Map();
  for (const row of inner.data) {
    const parsed = parseMinuteRow(row);
    if (parsed) byTime.set(parsed.time, parsed);
  }
  const sorted = [...byTime.values()].sort((left, right) => (left.time < right.time ? -1 : left.time > right.time ? 1 : 0));
  if (sorted.length === 0) {
    throw new QuantProviderError('PROVIDER_EMPTY_DATA', `${code} 没有通过校验的分时数据`);
  }

  let previousVolume = 0;
  let previousAmount = 0;
  const points = sorted.map((row, index) => {
    const volume = index === 0 ? row.cumulativeVolume : Math.max(0, row.cumulativeVolume - previousVolume);
    const amount = index === 0 ? row.cumulativeAmount : Math.max(0, row.cumulativeAmount - previousAmount);
    previousVolume = row.cumulativeVolume;
    previousAmount = row.cumulativeAmount;
    // 均价线是当日累计成交均价：用累计成交额 / 累计成交量(股)，不是当前一分钟的增量均价。
    const totalShares = row.cumulativeVolume * 100;
    const averagePrice = totalShares > 0 ? row.cumulativeAmount / totalShares : null;
    return {
      time: row.time,
      price: row.price,
      cumulativeVolume: row.cumulativeVolume,
      cumulativeAmount: row.cumulativeAmount,
      volume,
      amount,
      averagePrice,
    };
  });

  const quoteTime = quote ? parseTencentTimestamp(quote[30]) : null;
  const asOf = quoteTime ?? `${date}T${points[points.length - 1].time}:00+08:00`;
  return { date, previousClose, points, asOf };
}

// ---------------------------------------------------------------------------
// 东财资金流解析
// ---------------------------------------------------------------------------

/**
 * 解析东财 fflow daykline 响应。
 * 行顺序：date,mainNet,smallNet,mediumNet,largeNet,superLargeNet,...（金额元，仅取前 5 个金额字段）。
 * 缺失 '-' 记 null（不得转 0）并保留该日；其它非数字/非法日期/短行视为非法行跳过。
 * 按日期升序去重（重复日期后者覆盖前者）。返回 { points }。
 */
export function parseFundFlowPayload(payload) {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new QuantProviderError('PROVIDER_BAD_RESPONSE', '资金流响应不是有效对象');
  }
  assertUpstreamStatus(payload.rc, '东财资金流');
  const data = payload.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new QuantProviderError('PROVIDER_BAD_RESPONSE', '资金流响应缺少 data');
  }
  if (!Array.isArray(data.klines)) {
    throw new QuantProviderError('PROVIDER_BAD_RESPONSE', '资金流响应缺少 klines 数组');
  }
  if (data.klines.length === 0) {
    throw new QuantProviderError('PROVIDER_EMPTY_DATA', '东财资金流没有数据');
  }

  const byDate = new Map();
  for (const line of data.klines) {
    if (typeof line !== 'string') continue;
    const parts = line.split(',');
    if (parts.length < 6) continue;
    const date = parseIsoDate(parts[0]);
    if (date === null) continue;
    const point = { date };
    let valid = true;
    for (let index = 0; index < FLOW_KEYS.length; index += 1) {
      const token = parts[index + 1].trim();
      if (token === '-' || token === '') {
        point[FLOW_KEYS[index]] = null;
        continue;
      }
      const value = toFiniteNumber(token);
      if (value === null) {
        valid = false;
        break;
      }
      point[FLOW_KEYS[index]] = value;
    }
    if (valid) byDate.set(date, point);
  }
  const points = [...byDate.values()].sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0));
  if (points.length === 0) {
    throw new QuantProviderError('PROVIDER_EMPTY_DATA', '东财资金流没有通过校验的数据');
  }
  return { points };
}

// ---------------------------------------------------------------------------
// 网络请求（超时 + 重试 + 外部取消）
// ---------------------------------------------------------------------------

function abortedError(cause) {
  return new QuantProviderError('PROVIDER_ABORTED', '量化数据请求已取消', { cause });
}

function timeoutError(timeoutMs, cause) {
  return new QuantProviderError('PROVIDER_TIMEOUT', `上游请求超时（${timeoutMs}ms）`, { retryable: true, cause });
}

function networkError(cause) {
  return new QuantProviderError('PROVIDER_NETWORK_ERROR', '上游网络不可达', { retryable: true, cause });
}

function isAbortLike(error) {
  return error?.name === 'AbortError' || error?.name === 'TimeoutError';
}

function createRequestRunner({ fetchImpl, timeoutMs, retries }) {
  /** 单次尝试：带独立超时控制器；即使注入的 fetch 不理会 signal，race 也保证按时超时。 */
  async function attempt(url, headers, signal) {
    if (signal?.aborted) throw abortedError(signal.reason);
    const controller = new AbortController();
    let timedOut = false;
    let rejectGuard = null;
    const guard = new Promise((_, reject) => { rejectGuard = reject; });
    guard.catch(() => {});
    const timer = setTimeout(() => {
      timedOut = true;
      rejectGuard(timeoutError(timeoutMs));
      controller.abort(new Error('timeout'));
    }, timeoutMs);
    let onAbort = null;
    if (signal) {
      onAbort = () => {
        rejectGuard(abortedError(signal.reason));
        controller.abort(signal.reason);
      };
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const work = (async () => {
      let response;
      try {
        response = await fetchImpl(url, { signal: controller.signal, headers: { ...headers } });
      } catch (error) {
        if (signal?.aborted) throw abortedError(signal.reason);
        if (timedOut || controller.signal.aborted || isAbortLike(error)) throw timeoutError(timeoutMs, error);
        throw networkError(error);
      }
      if (!response || typeof response !== 'object' || typeof response.ok !== 'boolean') {
        throw new QuantProviderError('PROVIDER_BAD_RESPONSE', '上游响应对象非法');
      }
      if (!response.ok) {
        const status = Number.isInteger(response.status) ? response.status : 0;
        throw new QuantProviderError('PROVIDER_HTTP_ERROR', `上游返回 HTTP ${response.status}`, {
          status,
          retryable: status === 429 || status >= 500,
        });
      }
      if (typeof response.text !== 'function' && typeof response.json !== 'function') {
        throw new QuantProviderError('PROVIDER_BAD_RESPONSE', '上游响应对象不支持读取响应体');
      }
      let text;
      try {
        text = typeof response.text === 'function' ? await response.text() : JSON.stringify(await response.json());
      } catch (error) {
        if (signal?.aborted) throw abortedError(signal.reason);
        if (timedOut || controller.signal.aborted) throw timeoutError(timeoutMs, error);
        throw networkError(error);
      }
      if (typeof text !== 'string' || text.trim() === '') {
        throw new QuantProviderError('PROVIDER_BAD_RESPONSE', '上游返回空响应体');
      }
      try {
        return JSON.parse(text);
      } catch (error) {
        throw new QuantProviderError('PROVIDER_BAD_RESPONSE', '上游响应不是有效 JSON', { cause: error });
      }
    })();
    work.catch(() => {});

    try {
      return await Promise.race([work, guard]);
    } finally {
      clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
    }
  }

  /** 请求并解析 JSON；仅 retryable 错误会重试（最多 retries+1 次）；外部取消立即抛 PROVIDER_ABORTED 且不重试。 */
  return async function requestJson(url, { signal = null, headers = {} } = {}) {
    if (signal?.aborted) throw abortedError(signal.reason);
    let lastError = null;
    for (let index = 0; index <= retries; index += 1) {
      if (signal?.aborted) throw abortedError(signal.reason);
      try {
        return await attempt(url, headers, signal);
      } catch (error) {
        const wrapped = isQuantProviderError(error) ? error : networkError(error);
        if (signal?.aborted || wrapped.code === 'PROVIDER_ABORTED') throw wrapped;
        lastError = wrapped;
        if (!wrapped.retryable || index >= retries) throw wrapped;
      }
    }
    throw lastError ?? networkError();
  };
}

// ---------------------------------------------------------------------------
// Provider 工厂
// ---------------------------------------------------------------------------

/**
 * createQuantProvider({ fetch = globalThis.fetch, timeoutMs = 6000, retries = 1, now }?)
 * 返回 { fetchDaily, fetchIntraday, fetchBenchmark, fetchFundFlow }。
 * fetch 可注入用于离线单测；now 保留为可注入时钟（供上层/未来元数据使用）。
 */
export function createQuantProvider(options = {}) {
  const settings = options && typeof options === 'object' ? options : {};
  const fetchImpl = settings.fetch ?? globalThis.fetch;
  const rawTimeout = settings.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : DEFAULT_TIMEOUT_MS;
  const rawRetries = settings.retries ?? DEFAULT_RETRIES;
  const retries = Number.isFinite(rawRetries) && rawRetries >= 0 ? Math.floor(rawRetries) : DEFAULT_RETRIES;
  if (typeof fetchImpl !== 'function') {
    throw new QuantProviderError('PROVIDER_FETCH_MISSING', '当前运行时没有可用的 fetch');
  }
  const requestJson = createRequestRunner({ fetchImpl, timeoutMs, retries });

  async function fetchDaily(symbol, requestOptions = {}) {
    const signal = requestOptions?.signal ?? null;
    const stock = requireStock(symbol);
    const code = tencentCode(stock);
    const payload = await requestJson(buildDailyUrl(code), { signal, headers: TENCENT_HEADERS });
    const { candles, asOf } = parseDailyPayload(payload, code);
    return { stock, candles, asOf, provider: 'tencent', adjustment: 'qfq' };
  }

  async function fetchIntraday(symbol, requestOptions = {}) {
    const signal = requestOptions?.signal ?? null;
    const stock = requireStock(symbol);
    const code = tencentCode(stock);
    const payload = await requestJson(buildIntradayUrl(code), { signal, headers: TENCENT_HEADERS });
    const { date, previousClose, points, asOf } = parseIntradayPayload(payload, code);
    return { stock, date, previousClose, points, asOf, provider: 'tencent' };
  }

  async function fetchBenchmark(requestOptions = {}) {
    const signal = requestOptions?.signal ?? null;
    const payload = await requestJson(buildDailyUrl(BENCHMARK_CODE), { signal, headers: TENCENT_HEADERS });
    const { candles, asOf } = parseDailyPayload(payload, BENCHMARK_CODE);
    return { symbol: BENCHMARK_SYMBOL, name: BENCHMARK_NAME, candles, asOf, provider: 'tencent' };
  }

  async function fetchFundFlow(symbol, requestOptions = {}) {
    const signal = requestOptions?.signal ?? null;
    const stock = requireStock(symbol);
    const payload = await requestJson(buildFundFlowUrl(eastmoneySecid(stock)), { signal, headers: EASTMONEY_HEADERS });
    const { points } = parseFundFlowPayload(payload);
    return { points, asOf: null, provider: 'eastmoney' };
  }

  return { fetchDaily, fetchIntraday, fetchBenchmark, fetchFundFlow };
}

export default {
  createQuantProvider,
  QuantProviderError,
  isQuantProviderError,
  QUANT_STOCKS,
  providerInfo,
};
