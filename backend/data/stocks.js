/**
 * 青禾行情 · 固定样本（mock fixtures）
 *
 * 数据只用于界面演示：价格、成交量与市值均为人工设定的固定值，
 * 历史序列由 symbol 派生的确定性随机数生成，不依赖当前时间或网络。
 * 任何一次请求、任何一个进程得到的数值都完全一致。
 */

/** 固定行情快照时间（北京时间收盘后），全站统一展示。 */
export const AS_OF = '2026-12-02T15:00:00+08:00';

/** 历史序列的最后一个交易日。 */
export const AS_OF_DATE = '2026-12-02';

export const DATA_SOURCE = 'mock';

/** 区间 -> 交易日样本数。 */
export const RANGE_LENGTHS = Object.freeze({ '1W': 5, '1M': 22, '3M': 66, '1Y': 252 });

export const DEFAULT_RANGE = '1M';

export const RANGE_KEYS = Object.freeze(Object.keys(RANGE_LENGTHS));

const SERIES_LENGTH = RANGE_LENGTHS['1Y'];

/**
 * 股票主数据。price / previousClose 为定稿快照，
 * open / high / low / volume 由 symbol 派生的确定性随机数补齐。
 */
const FIXTURES = [
  {
    symbol: '600519',
    name: '贵州茅台',
    exchange: 'SSE',
    sector: '白酒',
    currency: 'CNY',
    price: 1685.2,
    previousClose: 1668.0,
    marketCap: 2_117_000_000_000,
    volumeBase: 3_200_000,
    volatility: 0.009,
    description: '高端酱香型白酒龙头，核心产品为飞天茅台与系列酒，渠道覆盖直销与经销网络。',
  },
  {
    symbol: '000001',
    name: '平安银行',
    exchange: 'SZSE',
    sector: '银行',
    currency: 'CNY',
    price: 11.62,
    previousClose: 11.55,
    marketCap: 225_400_000_000,
    volumeBase: 128_000_000,
    volatility: 0.01,
    description: '全国性股份制商业银行，零售金融与供应链金融并重，网点覆盖主要城市。',
  },
  {
    symbol: '300750',
    name: '宁德时代',
    exchange: 'SZSE',
    sector: '动力电池',
    currency: 'CNY',
    price: 258.4,
    previousClose: 261.9,
    marketCap: 1_137_000_000_000,
    volumeBase: 24_500_000,
    volatility: 0.017,
    description: '全球动力电池与储能系统供应商，产品覆盖乘用车、商用车与电网侧储能。',
  },
  {
    symbol: '600036',
    name: '招商银行',
    exchange: 'SSE',
    sector: '银行',
    currency: 'CNY',
    price: 39.85,
    previousClose: 39.42,
    marketCap: 1_005_000_000_000,
    volumeBase: 78_000_000,
    volatility: 0.01,
    description: '零售银行标杆，财富管理与信用卡业务占比高，资产质量稳健。',
  },
  {
    symbol: '601318',
    name: '中国平安',
    exchange: 'SSE',
    sector: '保险',
    currency: 'CNY',
    price: 52.3,
    previousClose: 51.88,
    marketCap: 955_000_000_000,
    volumeBase: 92_000_000,
    volatility: 0.011,
    description: '综合金融集团，业务覆盖寿险、财产险、银行、资管与医疗健康。',
  },
  {
    symbol: '000858',
    name: '五粮液',
    exchange: 'SZSE',
    sector: '白酒',
    currency: 'CNY',
    price: 142.6,
    previousClose: 144.15,
    marketCap: 553_000_000_000,
    volumeBase: 18_600_000,
    volatility: 0.012,
    description: '浓香型白酒代表企业，第八代五粮液为核心单品，渠道改革持续推进。',
  },
  {
    symbol: '002594',
    name: '比亚迪',
    exchange: 'SZSE',
    sector: '新能源汽车',
    currency: 'CNY',
    price: 285.9,
    previousClose: 282.3,
    marketCap: 832_000_000_000,
    volumeBase: 31_000_000,
    volatility: 0.016,
    description: '新能源汽车与动力电池垂直整合制造商，覆盖乘用车、商用车与电子代工。',
  },
  {
    symbol: '600900',
    name: '长江电力',
    exchange: 'SSE',
    sector: '电力',
    currency: 'CNY',
    price: 28.74,
    previousClose: 28.51,
    marketCap: 703_000_000_000,
    volumeBase: 45_000_000,
    volatility: 0.007,
    description: '大型水电运营商，机组主要分布于长江干流，现金流稳定、股息率较高。',
  },
  {
    symbol: 'AAPL',
    name: 'Apple',
    exchange: 'NASDAQ',
    sector: '消费电子',
    currency: 'USD',
    price: 241.35,
    previousClose: 239.8,
    marketCap: 3_620_000_000_000,
    volumeBase: 52_000_000,
    volatility: 0.012,
    description: '消费电子与服务平台公司，iPhone、Mac 与服务业务构成主要收入来源。',
  },
  {
    symbol: 'MSFT',
    name: 'Microsoft',
    exchange: 'NASDAQ',
    sector: '软件与云',
    currency: 'USD',
    price: 428.9,
    previousClose: 431.25,
    marketCap: 3_190_000_000_000,
    volumeBase: 21_000_000,
    volatility: 0.011,
    description: '企业软件与云计算公司，Azure、Microsoft 365 与 Copilot 产品线协同。',
  },
  {
    symbol: 'NVDA',
    name: 'NVIDIA',
    exchange: 'NASDAQ',
    sector: '半导体',
    currency: 'USD',
    price: 138.65,
    previousClose: 135.9,
    marketCap: 3_410_000_000_000,
    volumeBase: 210_000_000,
    volatility: 0.02,
    description: '加速计算与 AI 芯片供应商，数据中心 GPU 与网络产品为主要增长引擎。',
  },
  {
    symbol: '00700',
    name: '腾讯控股',
    exchange: 'HKEX',
    sector: '互联网',
    currency: 'HKD',
    price: 402.6,
    previousClose: 399.2,
    marketCap: 3_680_000_000_000,
    volumeBase: 18_000_000,
    volatility: 0.014,
    description: '互联网平台公司，社交、游戏、广告与金融科技构成核心业务。',
  },
];

const MS_PER_DAY = 86_400_000;

function round2(value) {
  return Math.round((value + Math.sign(value || 1) * Number.EPSILON) * 100) / 100;
}

/** FNV-1a：把 symbol 变成稳定的 32 位种子。 */
function hashString(input) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** mulberry32：轻量、可复现的伪随机数发生器。 */
function createRandom(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** 从 endDate 向前取 count 个工作日（周一至周五），返回升序 YYYY-MM-DD。 */
function tradingDates(endDate, count) {
  const dates = [];
  const cursor = new Date(`${endDate}T00:00:00Z`);
  while (dates.length < count) {
    const weekday = cursor.getUTCDay();
    if (weekday !== 0 && weekday !== 6) {
      dates.push(cursor.toISOString().slice(0, 10));
    }
    cursor.setTime(cursor.getTime() - MS_PER_DAY);
  }
  return dates.reverse();
}

/** 生成 252 个交易日的收盘价，最后一日等于 price、前一日等于 previousClose。 */
function buildSeries(fixture) {
  const random = createRandom(hashString(`qinghe:series:${fixture.symbol}`));
  const closes = new Array(SERIES_LENGTH);
  closes[SERIES_LENGTH - 1] = fixture.price;
  closes[SERIES_LENGTH - 2] = fixture.previousClose;
  for (let index = SERIES_LENGTH - 3; index >= 0; index -= 1) {
    const shock = (random() * 2 - 1) * fixture.volatility;
    closes[index] = Math.max(0.01, round2(closes[index + 1] / (1 + shock)));
  }
  const dates = tradingDates(AS_OF_DATE, SERIES_LENGTH);
  return Object.freeze(
    closes.map((close, index) => Object.freeze({ date: dates[index], close })),
  );
}

function buildStock(fixture, series) {
  const random = createRandom(hashString(`qinghe:day:${fixture.symbol}`));
  const open = Math.max(0.01, round2(fixture.previousClose * (1 + (random() * 2 - 1) * 0.005)));
  const high = round2(Math.max(open, fixture.price) * (1.006 + random() * 0.01));
  const low = round2(Math.min(open, fixture.price) * (1 - 0.006 - random() * 0.01));
  const change = round2(fixture.price - fixture.previousClose);
  const changePercent = round2((change / fixture.previousClose) * 100);
  const volume = Math.round((fixture.volumeBase * (0.8 + random() * 0.4)) / 100) * 100;

  return Object.freeze({
    symbol: fixture.symbol,
    name: fixture.name,
    exchange: fixture.exchange,
    sector: fixture.sector,
    currency: fixture.currency,
    price: fixture.price,
    previousClose: fixture.previousClose,
    open,
    high,
    low,
    volume,
    marketCap: fixture.marketCap,
    change,
    changePercent,
    description: fixture.description,
    series,
  });
}

const STOCKS = Object.freeze(FIXTURES.map((fixture) => buildStock(fixture, buildSeries(fixture))));

const STOCK_BY_SYMBOL = new Map(STOCKS.map((stock) => [stock.symbol, stock]));

const SUMMARY_FIELDS = Object.freeze([
  'symbol',
  'name',
  'exchange',
  'sector',
  'currency',
  'price',
  'change',
  'changePercent',
]);

const DETAIL_FIELDS = Object.freeze([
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
]);

function pick(source, fields) {
  const target = {};
  for (const field of fields) {
    target[field] = source[field];
  }
  return target;
}

/** 列表摘要（不含描述与盘口细节），每次返回全新对象，避免调用方互相影响。 */
export function listStocks(query = '') {
  const needle = typeof query === 'string' ? query.trim().toLowerCase() : '';
  const matched = needle === ''
    ? STOCKS
    : STOCKS.filter((stock) => (
      stock.symbol.toLowerCase().includes(needle) || stock.name.toLowerCase().includes(needle)
    ));
  return matched.map((stock) => pick(stock, SUMMARY_FIELDS));
}

export function isRange(value) {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(RANGE_LENGTHS, value);
}

export function findStock(symbol) {
  if (typeof symbol !== 'string') {
    return null;
  }
  return STOCK_BY_SYMBOL.get(symbol.trim().toUpperCase()) ?? null;
}

/**
 * 详情 + 该区间的历史收盘序列。
 * 所有区间共享同一条 252 日序列，因此 1W / 1M / 3M 必然是 1Y 的尾部切片。
 */
export function getStockDetail(symbol, range = DEFAULT_RANGE) {
  const stock = findStock(symbol);
  if (!stock || !isRange(range)) {
    return null;
  }
  return {
    stock: pick(stock, DETAIL_FIELDS),
    history: stock.series.slice(-RANGE_LENGTHS[range]).map((point) => ({
      date: point.date,
      close: point.close,
    })),
    range,
    dataSource: DATA_SOURCE,
    asOf: AS_OF,
  };
}

export function getStockCount() {
  return STOCKS.length;
}
