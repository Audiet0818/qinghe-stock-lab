/**
 * Provider 适配层：兼容具名导出与 default 导出，校验必需能力。
 * 只接受固定 ASTOCKS；不接收任何外部 URL。
 */
import { LIVE_DEFAULTS, BACKEND_ROOT } from './config.js';
import { LiveError } from './errors.js';

const SYMBOL_PATTERN = /^\d{6}$/;
const QUOTE_NUMERIC_FIELDS = [
  'price',
  'previousClose',
  'open',
  'high',
  'low',
  'volume',
  'marketCap',
  'change',
  'changePercent',
];

export const PROVIDER_MODULE_PATH = new URL('../providers/tencent.js', import.meta.url).href;

function numberOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** 保留 null（上游缺字段），不借用其它字段兜底。 */
export function normalizeQuoteRow(entry, { fetchedAt, fallbackProvider = 'tencent' } = {}) {
  const stock = entry?.stock;
  if (!stock || typeof stock.symbol !== 'string' || !SYMBOL_PATTERN.test(stock.symbol)) {
    throw new LiveError('PROVIDER_BAD_RESPONSE', '上游报价缺少股票代码', { status: 502 });
  }
  const row = {
    symbol: stock.symbol,
    name: typeof stock.name === 'string' && stock.name !== '' ? stock.name : null,
    exchange: typeof stock.exchange === 'string' ? stock.exchange : null,
    sector: typeof stock.sector === 'string' ? stock.sector : null,
    currency: typeof stock.currency === 'string' ? stock.currency : null,
    description: typeof stock.description === 'string' ? stock.description : null,
    asOf: typeof entry?.asOf === 'string' && entry.asOf !== '' ? entry.asOf : null,
    fetchedAt,
    provider: typeof entry?.provider === 'string' && entry.provider !== ''
      ? entry.provider
      : fallbackProvider,
  };
  for (const field of QUOTE_NUMERIC_FIELDS) {
    row[field] = numberOrNull(stock[field]);
  }
  return row;
}

export function normalizeProvider(candidate) {
  let source = candidate ?? {};
  if (typeof source.fetchQuotes !== 'function' && source.default) {
    source = source.default;
  }
  const astocks = Array.isArray(source.ASTOCKS) ? source.ASTOCKS : null;
  if (!astocks || astocks.length === 0) {
    throw new LiveError('PROVIDER_INVALID', 'provider 未提供 ASTOCKS', { status: 503 });
  }
  for (const stock of astocks) {
    if (!stock || typeof stock.symbol !== 'string' || !SYMBOL_PATTERN.test(stock.symbol)) {
      throw new LiveError('PROVIDER_INVALID', 'ASTOCKS 含非法股票代码', { status: 503 });
    }
  }
  for (const method of ['fetchQuotes', 'fetchQuote', 'fetchHistory']) {
    if (typeof source[method] !== 'function') {
      throw new LiveError('PROVIDER_INVALID', 'provider 缺少 ' + method, { status: 503 });
    }
  }
  const bySymbol = new Map(astocks.map((stock) => [stock.symbol, stock]));
  return {
    providerInfo: source.providerInfo ?? null,
    ASTOCKS: astocks,
    symbols: astocks.map((stock) => stock.symbol),
    bySymbol,
    fetchQuotes: source.fetchQuotes,
    fetchQuote: source.fetchQuote,
    fetchHistory: source.fetchHistory,
    ProviderErrorClass: source.ProviderError ?? null,
  };
}

/** 生产默认 provider：动态 import，测试注入 Fake 时不会加载网络模块。 */
export async function loadDefaultProvider(options = {}) {
  const modulePath = options.modulePath ?? PROVIDER_MODULE_PATH;
  const moduleNamespace = await import(modulePath);
  return normalizeProvider(moduleNamespace);
}

export { BACKEND_ROOT, LIVE_DEFAULTS };
