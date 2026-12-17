/**
 * 腾讯财经公开行情 provider（青禾行情 · 真实数据升级）
 *
 * 数据源（2026-12-03 实测可用）：
 *   报价  https://qt.gtimg.cn/q=sh600519,sz000001
 *         GBK/GB18030 文本，每行 v_sh600519="f0~f1~..."; 共 88 个字段。
 *   日线  https://proxy.finance.qq.com/ifzqgtimg/appstock/app/fqkline/get?param=sh600519,day,,,320,qfq
 *         JSON，data[code].qfqday 或 data[code].day 为
 *         [[date, open, close, high, low, volume(手)], ...]。
 *   日线备用（腾讯 proxy/web/ifzq 均失败后整体切换，2026-12-17 实测）
 *         https://money.finance.sina.com.cn/.../CN_MarketData.getKLineData?symbol=sh600519...
 *         + https://finance.sina.com.cn/realstock/company/sh600519/qfq.js
 *         复用 quant/sina.js 的前复权清洗，只按旧契约输出 [{date, close}]，不跨源拼接。
 *
 * 单位约定（对外统一）：
 *   volume   股   （源为手，×100）
 *   marketCap 元  （仅取字段 45 总市值，亿元×1e8；缺失为 null，不用 44 流通市值冒充）
 *   asOf     ISO 8601，带 +08:00（源时间为北京时间）
 *
 * 错误统一为 ProviderError（带 code），不向上抛 HTML/堆栈。
 */
import { findStock, listStocks } from '../data/stocks.js';
import {
  SinaDataError,
  buildSinaKlineUrl,
  buildSinaQfqUrl,
  parseSinaDailyPayload,
} from '../quant/sina.js';

const QUOTE_BASE = 'https://qt.gtimg.cn';
const HISTORY_BASE = 'https://proxy.finance.qq.com';
const HISTORY_APP = '/ifzqgtimg/appstock/app/fqkline/get';
const HISTORY_URLS = [
  `${HISTORY_BASE}${HISTORY_APP}`,
  'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get',
  'https://ifzq.gtimg.cn/appstock/app/fqkline/get',
];

const SINA_REFERER = 'https://finance.sina.com.cn/';

const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_RETRIES = 1;
const HISTORY_BARS = 320;
const MAX_HISTORY_BARS = 320;

const A_SHARE_RE = /^\d{6}$/;

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

/** provider 元信息，供 /api/data/status 展示。 */
export const providerInfo = Object.freeze({
  id: 'tencent',
  name: '腾讯财经',
  quoteUrl: QUOTE_BASE,
  historyUrl: HISTORY_BASE,
});

/**
 * 可采集的 A 股主数据：取自 backend/data/stocks.js 的 6 位 A 股，
 * 名称/板块/描述沿用同一份主数据，避免两处维护。
 */
export const ASTOCKS = Object.freeze(
  listStocks()
    .filter((item) => A_SHARE_RE.test(item.symbol))
    .map((item) => {
      const detail = findStock(item.symbol);
      return Object.freeze({
        symbol: item.symbol,
        name: item.name,
        exchange: item.exchange,
        sector: item.sector,
        currency: item.currency,
        description: detail?.description ?? '',
      });
    }),
);

const STOCK_BY_SYMBOL = new Map(ASTOCKS.map((stock) => [stock.symbol, stock]));

export class ProviderError extends Error {
  constructor(code, message, options = {}) {
    super(message, options);
    this.name = 'ProviderError';
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.status = options.status ?? null;
  }
}

/** 交易所 -> 腾讯前缀。 */
export function marketPrefix(stock) {
  if (stock.exchange === 'SSE') return 'sh';
  if (stock.exchange === 'SZSE') return 'sz';
  return stock.symbol.startsWith('6') ? 'sh' : 'sz';
}

export function quoteKey(stock) {
  return marketPrefix(stock) + stock.symbol;
}

/** 解码腾讯报价响应（GBK/GB18030）；运行时不支持时退回 UTF-8。 */
export function decodeQuoteBytes(buffer) {
  try {
    return new TextDecoder('gb18030').decode(buffer);
  } catch {
    return new TextDecoder('utf-8').decode(buffer);
  }
}

function toNumber(raw) {
  if (raw === undefined || raw === null) return null;
  const text = String(raw).trim();
  if (text === '' || text === '-' || text === '--') return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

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

/** YYYY-MM-DD 严格校验，非法返回 null。 */
function parseHistoryDate(raw) {
  const text = String(raw ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const year = Number(text.slice(0, 4));
  const month = Number(text.slice(5, 7));
  const day = Number(text.slice(8, 10));
  return isValidCalendarDate(year, month, day) ? text : null;
}

/** 20261203161433 -> 2026-12-03T16:14:33+08:00；非法日期或越界时分秒返回 null。 */
export function parseQuoteTime(raw) {
  const text = String(raw ?? '').trim();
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

/**
 * 解析一行报价。fields 为 ~ 分隔后的数组（索引即源字段位）。
 * 返回 { quote, warnings }；关键字段缺失或价格无效返回 null。
 */
export function parseQuoteFields(stock, fields) {
  const price = toNumber(fields[3]);
  const previousClose = toNumber(fields[4]);
  if (!(price > 0) || price === null) {
    return null;
  }

  const warnings = [];
  const openRaw = toNumber(fields[5]);
  const open = openRaw !== null && openRaw > 0 ? openRaw : null;
  const highRaw = toNumber(fields[33]);
  const high = highRaw !== null && highRaw > 0 ? highRaw : null;
  const lowRaw = toNumber(fields[34]);
  const low = lowRaw !== null && lowRaw > 0 ? lowRaw : null;

  const lots = toNumber(fields[6]) ?? toNumber(fields[36]);
  const volume = lots === null ? null : Math.round(lots * 100);
  if (lots === null) warnings.push('volume');

  // 只认字段 45（总市值）；字段 44 是流通市值，缺失时不得代替，返回 null 交给上层标记缺失。
  const marketCapYi = toNumber(fields[45]);
  const marketCap = marketCapYi !== null && marketCapYi > 0
    ? Math.round(marketCapYi * 1e8)
    : null;
  if (marketCap === null) warnings.push('marketCap');

  let change = toNumber(fields[31]);
  let changePercent = toNumber(fields[32]);
  if (change === null && previousClose !== null) {
    change = Math.round((price - previousClose) * 100) / 100;
  }
  if (changePercent === null && previousClose) {
    changePercent = Math.round((change / previousClose) * 10000) / 100;
  }

  const name = typeof fields[1] === 'string' ? fields[1].replace(/\s+/g, '') : '';

  return {
    quote: {
      stock: {
        symbol: stock.symbol,
        name: stock.name || name,
        exchange: stock.exchange,
        sector: stock.sector,
        currency: stock.currency,
        price,
        previousClose,
        open,
        high,
        low,
        volume,
        marketCap,
        change,
        changePercent,
        description: stock.description,
      },
      asOf: parseQuoteTime(fields[30]),
      provider: 'tencent',
    },
    warnings,
  };
}

/** 解析整段报价文本，返回 { quotes, missing }。 */
export function parseQuoteText(text, stocks) {
  const byKey = new Map(stocks.map((stock) => [quoteKey(stock), stock]));
  const quotes = [];
  const missing = new Set(byKey.keys());

  for (const line of String(text).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    const match = /^v_([a-z]{2}\d{6})="(.*)";?$/.exec(trimmed);
    if (!match) continue;
    const stock = byKey.get(match[1]);
    if (!stock) continue;
    const fields = match[2].split('~');
    if (fields.length < 46) continue;
    const parsed = parseQuoteFields(stock, fields);
    if (!parsed) continue;
    quotes.push(parsed.quote);
    missing.delete(match[1]);
  }

  return { quotes, missing: [...missing] };
}

/**
 * 解析日线 JSON。兼容 qfqday / day 两种键；
 * 清洗为日期升序、按日期去重、仅保留有效正数收盘价，最多保留最近 320 条。
 */
export function parseHistoryPayload(payload, code) {
  const node = payload?.data?.[code];
  if (!node || typeof node !== 'object') {
    return { history: [], asOf: null };
  }
  const rows = Array.isArray(node.qfqday) && node.qfqday.length > 0
    ? node.qfqday
    : (Array.isArray(node.day) ? node.day : []);

  const byDate = new Map();
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 3) continue;
    const date = parseHistoryDate(row[0]);
    if (date === null) continue;
    const close = Number(row[2]);
    if (!Number.isFinite(close) || close <= 0) continue;
    byDate.set(date, close);
  }

  const history = [...byDate.entries()]
    .sort((left, right) => (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0))
    .slice(-MAX_HISTORY_BARS)
    .map(([date, close]) => ({ date, close }));

  let asOf = null;
  const qt = node.qt?.[code];
  if (Array.isArray(qt)) {
    asOf = parseQuoteTime(qt[30]);
  }
  if (!asOf && history.length > 0) {
    asOf = history[history.length - 1].date;
  }

  return { history, asOf };
}

/** 新浪解析错误映射到旧 ProviderError 词表；ProviderError（HTTP/超时/取消/网络）原样保留。 */
function mapSinaHistoryError(error) {
  if (error instanceof ProviderError) return error;
  if (error instanceof SinaDataError) {
    if (error.code === 'SINA_BAD_RESPONSE') {
      return new ProviderError('PROVIDER_BAD_RESPONSE', error.message, { cause: error });
    }
    // 空日线、缺因子导致无法生成前复权历史，均没有可用日线。
    return new ProviderError('PROVIDER_EMPTY_HISTORY', error.message, { cause: error });
  }
  return new ProviderError('PROVIDER_BAD_RESPONSE', '新浪日线解析失败', { cause: error });
}

function resolveStock(symbol) {
  const normalized = typeof symbol === 'string' ? symbol.trim().toUpperCase() : '';
  return STOCK_BY_SYMBOL.get(normalized) ?? null;
}

function isTimeout(error) {
  return error?.name === 'AbortError' || error?.name === 'TimeoutError';
}

/**
 * 创建 provider 实例。fetchImpl / decode 可注入，便于离线单测。
 */
export function createTencentProvider(options = {}) {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const decode = options.decode ?? decodeQuoteBytes;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retries = options.retries ?? DEFAULT_RETRIES;
  const now = options.now ?? (() => new Date());

  if (typeof fetchImpl !== 'function') {
    throw new ProviderError('PROVIDER_FETCH_MISSING', '当前运行时没有可用的 fetch');
  }

  async function request(url, { signal, encoding, accept, referer } = {}) {
    if (signal?.aborted) {
      throw new ProviderError('PROVIDER_ABORTED', '请求已取消');
    }

    let attempt = 0;
    let lastError = null;

    while (attempt <= retries) {
      const controller = new AbortController();
      const onAbort = () => controller.abort(signal?.reason);
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) controller.abort(signal.reason);
      const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
      try {
        const response = await fetchImpl(url, {
          signal: controller.signal,
          headers: {
            'User-Agent': USER_AGENT,
            Referer: referer ?? 'https://gu.qq.com/',
            Accept: accept ?? '*/*',
          },
        });
        if (!response.ok) {
          const error = new ProviderError(
            'PROVIDER_HTTP_ERROR',
            `上游返回 HTTP ${response.status}`,
            { status: response.status, retryable: response.status >= 500 || response.status === 429 },
          );
          throw error;
        }
        const buffer = Buffer.from(await response.arrayBuffer());
        const text = encoding === 'utf-8'
          ? new TextDecoder('utf-8').decode(buffer)
          : decode(buffer);
        return { text, bytes: buffer.length, fetchedAt: now().toISOString() };
      } catch (error) {
        // 超时判定依赖 controller 的中止状态：fetch 抛出的错误可能只是普通 Error（name=Error），
        // 不能靠 error.name 识别；外部取消优先于超时。
        const abortedByDeadline = controller.signal.aborted && !signal?.aborted;
        if (signal?.aborted) {
          throw new ProviderError('PROVIDER_ABORTED', '请求已取消', { cause: error });
        }
        const wrapped = error instanceof ProviderError
          ? error
          : abortedByDeadline || isTimeout(error)
            ? new ProviderError('PROVIDER_TIMEOUT', `上游请求超过 ${timeoutMs}ms`, { cause: error, retryable: true })
            : new ProviderError('PROVIDER_NETWORK_ERROR', '上游网络不可达', { cause: error, retryable: true });
        lastError = wrapped;
        if (!wrapped.retryable || attempt === retries) {
          throw wrapped;
        }
        attempt += 1;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      }
    }
    throw lastError ?? new ProviderError('PROVIDER_NETWORK_ERROR', '上游网络不可达');
  }

  async function fetchQuotes(symbols, { signal } = {}) {
    const list = Array.isArray(symbols) ? symbols : [];
    const stocks = [];
    const unknown = [];
    for (const symbol of list) {
      const stock = resolveStock(symbol);
      if (stock) stocks.push(stock);
      else unknown.push(String(symbol));
    }
    if (unknown.length > 0) {
      throw new ProviderError('PROVIDER_UNKNOWN_SYMBOL', `不支持的股票代码：${unknown.join(',')}`);
    }
    if (stocks.length === 0) {
      return [];
    }

    const url = `${QUOTE_BASE}/q=${stocks.map(quoteKey).join(',')}`;
    const { text } = await request(url, { signal, accept: '*/*' });
    const { quotes, missing } = parseQuoteText(text, stocks);
    if (quotes.length === 0) {
      throw new ProviderError('PROVIDER_EMPTY_QUOTE', '上游未返回任何有效报价');
    }
    if (missing.length > 0) {
      console.warn('[tencent] 上游缺少报价:', missing.join(','));
    }
    return quotes;
  }

  async function fetchQuote(symbol, { signal } = {}) {
    const stock = resolveStock(symbol);
    if (!stock) {
      throw new ProviderError('PROVIDER_UNKNOWN_SYMBOL', `不支持的股票代码：${String(symbol)}`);
    }
    const quotes = await fetchQuotes([stock.symbol], { signal });
    const quote = quotes.find((item) => item.stock.symbol === stock.symbol);
    if (!quote) {
      throw new ProviderError('PROVIDER_EMPTY_QUOTE', `${stock.symbol} 没有有效报价`);
    }
    return quote;
  }

  /**
   * 腾讯三源均失败后的整体新浪备用：原始日线 + qfq.js 并行，复用 quant/sina.js 清洗。
   * 仍按旧历史契约只输出 [{date, close}]；asOf 恒为 null（新浪端点不提供行情时间）。
   */
  async function fetchSinaHistory(stock, code, signal) {
    if (signal?.aborted) {
      throw new ProviderError('PROVIDER_ABORTED', '请求已取消');
    }
    const controller = new AbortController();
    const onAbort = () => controller.abort(signal?.reason);
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) controller.abort(signal.reason);
    try {
      const [rawResult, qfqResult] = await Promise.all([
        request(buildSinaKlineUrl(code), {
          signal: controller.signal,
          encoding: 'utf-8',
          accept: 'application/json, text/plain, */*',
          referer: SINA_REFERER,
        }),
        request(buildSinaQfqUrl(code), {
          signal: controller.signal,
          encoding: 'utf-8',
          accept: '*/*',
          referer: SINA_REFERER,
        }),
      ]);
      let rawPayload;
      try {
        rawPayload = JSON.parse(rawResult.text);
      } catch (error) {
        throw new ProviderError('PROVIDER_BAD_RESPONSE', '新浪日线响应不是有效 JSON', { cause: error });
      }
      const { candles, asOf } = parseSinaDailyPayload(rawPayload, qfqResult.text, { index: false });
      const history = candles.map(({ date, close }) => ({ date, close }));
      if (history.length === 0) {
        throw new ProviderError('PROVIDER_EMPTY_HISTORY', `${stock.symbol} 没有可用日线`);
      }
      return { history, asOf: asOf ?? null, provider: 'sina' };
    } catch (error) {
      if (signal?.aborted) {
        throw new ProviderError('PROVIDER_ABORTED', '请求已取消', { cause: error });
      }
      throw mapSinaHistoryError(error);
    } finally {
      controller.abort();
      signal?.removeEventListener('abort', onAbort);
    }
  }
  async function fetchHistory(symbol, { signal } = {}) {
    const stock = resolveStock(symbol);
    if (!stock) {
      throw new ProviderError('PROVIDER_UNKNOWN_SYMBOL', `不支持的股票代码：${String(symbol)}`);
    }
    const code = quoteKey(stock);
    for (const endpoint of HISTORY_URLS) {
      const url = `${endpoint}?param=${code},day,,,${HISTORY_BARS},qfq`;
      try {
        const { text } = await request(url, { signal, encoding: 'utf-8', accept: 'application/json, text/plain, */*' });
        let payload;
        try {
          payload = JSON.parse(text);
        } catch (error) {
          throw new ProviderError('PROVIDER_BAD_RESPONSE', '上游日线响应不是有效 JSON', { cause: error });
        }
        if (payload?.code !== 0) {
          throw new ProviderError('PROVIDER_BAD_RESPONSE', `上游日线返回错误码 ${payload?.code ?? 'unknown'}`);
        }
        const { history, asOf } = parseHistoryPayload(payload, code);
        if (history.length === 0) {
          throw new ProviderError('PROVIDER_EMPTY_HISTORY', `${stock.symbol} 没有可用日线`);
        }
        return { history, asOf, provider: 'tencent' };
      } catch (error) {
        if (error?.code === 'PROVIDER_ABORTED') throw error;
      }
    }
    // 腾讯三个历史端点均失败后才整体切换新浪；不跨源拼接，也不把新浪失败改写成成功。
    return fetchSinaHistory(stock, code, signal);
  }

  return {
    providerInfo,
    ASTOCKS,
    fetchQuotes,
    fetchQuote,
    fetchHistory,
  };
}

const defaultProvider = createTencentProvider();

export function fetchQuotes(symbols, options = {}) {
  return defaultProvider.fetchQuotes(symbols, options);
}

export function fetchQuote(symbol, options = {}) {
  return defaultProvider.fetchQuote(symbol, options);
}

export function fetchHistory(symbol, options = {}) {
  return defaultProvider.fetchHistory(symbol, options);
}

export default {
  providerInfo,
  ASTOCKS,
  fetchQuotes,
  fetchQuote,
  fetchHistory,
  createTencentProvider,
};
