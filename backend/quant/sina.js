/**
 * 青禾行情 · 新浪前复权备用源纯解析 / 复权 helper（task-29）
 *
 * 数据源（2026-12-17 实测，不依赖运行网络；本文件只做纯解析与换算）：
 *   原始日线：https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=sh600519&scale=240&ma=no&datalen=320
 *     JSON 数组 [{day, open, high, low, close, volume}]；未复权价格、volume 单位为股（指数为原始点位与股数）。
 *   前复权因子：https://finance.sina.com.cn/realstock/company/sh600519/qfq.js
 *     JS 文本 var sh600519qfq={"total":33,"data":[{"d":"2026-06-26","f":"1.0000000000000000"},...]}，后跟 base64 尾注；
 *     data 按日期降序，f 为累计前复权因子（最新通常为 1）；日期记录日当天起生效。
 *
 * 复权口径与 AkShare stock_zh_a_sina.py（adjust='qfq'）+ ffill_to_index：
 *   对每根原始 K 线，取其交易日不晚于该日的最近一条有效因子记录（1900-01-01 哨兵覆盖窗口），
 *   OHLC = raw / factor 后 round2；volume 保持成交股数再 /100 换成手（不四舍五入，保留零股真实量）。
 *   指数（sh000001）不复权：OHLC 原样保留（可为 3 位小数），volume(股)/100=手；不请求因子。
 *   新浪口径为乘法因子（raw/f），与腾讯加法定价前复权存在系统性小数差；仅作同源整体回退，不跨源拼接。
 */

export const SINA_KLINE_BASE_URL = 'https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData';
export const SINA_QFQ_BASE_URL = 'https://finance.sina.com.cn/realstock/company';
export const SINA_BARS = 320;
const MIN_YEAR = 1900;
const MAX_YEAR = 2999;
const NUMERIC_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/** 新浪数据解析/复权失败（纯 helper 错误；由 provider 映射为 PROVIDER_BAD_RESPONSE / PROVIDER_EMPTY_DATA）。 */
export class SinaDataError extends Error {
  constructor(code, message, options = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'SinaDataError';
    this.code = code;
  }
}

function badResponse(message, options) {
  return new SinaDataError('SINA_BAD_RESPONSE', message, options);
}

function missingFactor(message, options) {
  return new SinaDataError('SINA_MISSING_FACTOR', message, options);
}

function emptyData(message) {
  return new SinaDataError('SINA_EMPTY_DATA', message);
}

/** 新浪原始日线 URL（未复权，symbol 形如 sh600519 / sh000001，日线 320 根）。 */
export function buildSinaKlineUrl(code) {
  return `${SINA_KLINE_BASE_URL}?symbol=${code}&scale=240&ma=no&datalen=${SINA_BARS}`;
}

/** 新浪前复权因子 URL（qfq.js，仅股票使用；指数不复权不请求）。 */
export function buildSinaQfqUrl(code) {
  return `${SINA_QFQ_BASE_URL}/${code}/qfq.js`;
}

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

/** 严格十进制数字：仅接受 number 或十进制数字字符串；''、'-'、'NaN'、null 等返回 null。 */
function toFiniteNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (text === '' || !NUMERIC_RE.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/** 两位小数四舍五入（仅用于 stock 复权后的 OHLC）；非有限返回 null。 */
function round2(value) {
  if (!Number.isFinite(value)) return null;
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return Number.isFinite(rounded) ? rounded : null;
}

function isValidOhlc(open, high, low, close, volume) {
  if (open < 0 || close <= 0 || high < 0 || low < 0 || volume < 0) return false;
  // high 是 {open, close, low} 的上界，low 是 {open, close, high} 的下界。
  if (high < Math.max(open, close, low)) return false;
  if (low > Math.min(open, close, high)) return false;
  return true;
}

/**
 * 解析新浪原始日线 JSON（未复权）。
 * 仅接受数组；逐行校验 day / OHLC / volume(股)，非法行跳过；重复日期后者覆盖，按日期升序，
 * 最多保留最近 SINA_BARS=320 根。返回 [{date, open, high, low, close, volumeShares}]。
 * 非数组抛 SINA_BAD_RESPONSE；空数组或全部非法行抛 SINA_EMPTY_DATA。
 */
export function parseSinaKlinePayload(payload) {
  if (!Array.isArray(payload)) throw badResponse('新浪日线响应不是 JSON 数组');
  if (payload.length === 0) throw emptyData('新浪日线没有数据');

  const byDate = new Map();
  for (const row of payload) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    const date = parseIsoDate(row.day);
    if (date === null) continue;
    const open = toFiniteNumber(row.open);
    const high = toFiniteNumber(row.high);
    const low = toFiniteNumber(row.low);
    const close = toFiniteNumber(row.close);
    const volumeShares = toFiniteNumber(row.volume);
    if (open === null || high === null || low === null || close === null || volumeShares === null) continue;
    if (!isValidOhlc(open, high, low, close, volumeShares)) continue;
    byDate.set(date, { date, open, high, low, close, volumeShares });
  }
  let rows = [...byDate.values()].sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0));
  if (rows.length === 0) throw emptyData('新浪日线没有通过校验的数据');
  if (rows.length > SINA_BARS) rows = rows.slice(-SINA_BARS);
  return rows;
}

/**
 * 解析新浪 qfq.js 前复权因子文本。
 * 真实结构：var <code>qfq={"total":N,"data":[{"d":"YYYY-MM-DD","f":"1.0000..."},...]}，后跟 base64 尾注。
 * 严格校验外层变量声明、JSON、data 数组与每条记录的 d（有效公历日期）/ f（正有限数）；
 * 重复日期后者覆盖，返回按日期升序的 [{date, factor}]。
 * data 为空或没有任何可用因子抛 SINA_MISSING_FACTOR（该源失败）；其余结构/数值非法抛 SINA_BAD_RESPONSE。
 */
export function parseSinaQfqFactors(text) {
  if (typeof text !== 'string' || text.trim() === '') throw badResponse('新浪前复权因子响应为空');
  const source = text.trim();
  const open = source.indexOf('{');
  const close = source.lastIndexOf('}');
  if (open < 1 || close <= open) throw badResponse('新浪前复权因子响应缺少 JSON 对象');
  const prefix = source.slice(0, open).trim();
  if (!/^var\s+[A-Za-z_$][A-Za-z0-9_$]*\s*=\s*$/.test(prefix)) {
    throw badResponse('新浪前复权因子响应不是预期的 var xxxqfq={...} 结构');
  }
  let parsed;
  try {
    parsed = JSON.parse(source.slice(open, close + 1));
  } catch (error) {
    throw badResponse('新浪前复权因子 JSON 解析失败', { cause: error });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.data)) {
    throw badResponse('新浪前复权因子响应缺少 data 数组');
  }
  if (parsed.data.length === 0) throw missingFactor('新浪前复权因子列表为空');

  const byDate = new Map();
  for (const record of parsed.data) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      throw badResponse('新浪前复权因子记录不是对象');
    }
    const date = parseIsoDate(record.d);
    if (date === null) throw badResponse(`新浪前复权因子日期非法：${String(record.d)}`);
    const factor = toFiniteNumber(record.f);
    if (factor === null || factor <= 0) {
      throw badResponse(`新浪前复权因子必须为正有限数（${date}）：${String(record.f)}`);
    }
    // 与 AkShare drop_duplicates(keep='last') 一致：同日期保留原响应中最后一条。
    byDate.set(date, factor);
  }
  if (byDate.size === 0) throw missingFactor('新浪前复权因子没有可用记录');
  return [...byDate.entries()]
    .map(([date, factor]) => ({ date, factor }))
    .sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0));
}

/**
 * 解析新浪日线并生成契约 candles（同一响应内完成原始日线与因子换算，不跨源拼接）。
 * - 股票（index=false）：必须提供有效 qfq.js 文本；按记录日期 ffill 因子，OHLC=raw/factor 后 round2，volumeShares/100=手。
 *   任意有效原始交易日早于首条可用因子（缺失因子）则该源整体失败（SINA_MISSING_FACTOR），绝不退回未复权价格。
 * - 指数（index=true）：不读取 qfq.js、不复权，OHLC 原样保留，volumeShares/100=手。
 * 返回 { candles, asOf: null }；asOf 恒为 null（新浪日线端点不提供行情时间，不伪造）。
 */
export function parseSinaDailyPayload(rawPayload, qfqText, options = {}) {
  const index = options?.index === true;
  const rawRows = parseSinaKlinePayload(rawPayload);
  const volumeToLots = (shares) => shares / 100;

  if (index) {
    const candles = rawRows.map((row) => ({
      date: row.date,
      open: row.open,
      high: row.high,
      low: row.low,
      close: row.close,
      volume: volumeToLots(row.volumeShares),
    }));
    return { candles, asOf: null };
  }

  const factors = parseSinaQfqFactors(qfqText);
  let cursor = -1;
  const candles = [];
  for (const row of rawRows) {
    // ffill_to_index 等价：取日期 <= 交易日的最近一条因子记录；记录日当天使用新因子。
    while (cursor + 1 < factors.length && factors[cursor + 1].date <= row.date) cursor += 1;
    if (cursor < 0) throw missingFactor(`新浪前复权缺少 ${row.date} 及之前的有效因子`);
    const factor = factors[cursor].factor;
    const open = round2(row.open / factor);
    const high = round2(row.high / factor);
    const low = round2(row.low / factor);
    const close = round2(row.close / factor);
    const volume = volumeToLots(row.volumeShares);
    if (open === null || high === null || low === null || close === null || !Number.isFinite(volume)) continue;
    if (!isValidOhlc(open, high, low, close, volume)) continue;
    candles.push({ date: row.date, open, high, low, close, volume });
  }
  if (candles.length === 0) throw emptyData('新浪复权后没有通过校验的日线');
  return { candles, asOf: null };
}

export default {
  buildSinaKlineUrl,
  buildSinaQfqUrl,
  parseSinaKlinePayload,
  parseSinaQfqFactors,
  parseSinaDailyPayload,
};
