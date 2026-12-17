/**
 * 量化数据 Provider 离线单测（shared task-17；task-25/task-27/task-29 覆盖日线/指数顺序回退）。
 *
 * 全部通过注入 fetch 驱动，不访问网络。fixture 形状/数值来自 2026-12-17 对公开接口的实测：
 *   - 日线/指数：腾讯 proxy/web/ifzq 的 fqkline（股票 qfqday，指数只有 day 键），行 [date, open, close, high, low, volume(手)]。
 *   - 日线备用：新浪 raw 数组 [{day,open,high,low,close,volume(股)}] + qfq.js 因子 var xxx={data:[{d,f}]}；
 *     provider 同源并行请求，股票 OHLC=raw/ffill(factor) 后 round2、指数 OHLC 原样保留，volume 均 /100=手（不取整）。
 *   - 日线最后备用：东财 push2his kline，行 date,open,close,high,low,volume(手),...；fqt=1 前复权。
 *   - 分时：腾讯 minute/query，行 "HHmm price cumulativeVolume(手) cumulativeAmount(元)"。
 *   - 资金流：东财 fflow daykline，行 date + 5 个金额（元），缺失为 "-"。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import providerDefault, {
  DAILY_BARS,
  QUANT_STOCKS,
  QuantProviderError,
  SinaDataError,
  buildDailyUrl,
  buildDailyWebUrl,
  buildDailyIfzqUrl,
  buildEastmoneyDailyUrl,
  buildFundFlowUrl,
  buildIntradayUrl,
  buildSinaKlineUrl,
  buildSinaQfqUrl,
  createQuantProvider,
  eastmoneySecid,
  findQuantStock,
  isQuantProviderError,
  parseDailyPayload,
  parseEastmoneyDailyPayload,
  parseFundFlowPayload,
  parseIntradayPayload,
  parseSinaDailyPayload,
  parseSinaKlinePayload,
  parseSinaQfqFactors,
  parseTencentTimestamp,
  providerInfo,
  tencentCode,
} from '../quant/provider.js';

// ---------------------------------------------------------------------------
// 测试辅助
// ---------------------------------------------------------------------------

/** 构造一个最小可用的腾讯 qt 数组（下标 4=昨收、30=行情时间戳）。 */
function qt(overrides = {}) {
  const row = new Array(40).fill('');
  row[1] = '测试证券';
  row[3] = '10.50';
  row[4] = '10.20';
  row[30] = '20261217090000';
  for (const [key, value] of Object.entries(overrides)) row[Number(key)] = value;
  return row;
}

/**
 * 腾讯 fqkline 日线响应。
 * dayOnly=true 只给 day 键（模拟上证指数）；qfqdayEmpty=true 给空 qfqday + day（验证回退边界）。
 */
function dailyPayload(rows, code = 'sh600519', options = {}) {
  const node = {};
  if (options.dayOnly) node.day = rows;
  else if (options.qfqdayEmpty) {
    node.qfqday = [];
    node.day = rows;
  } else node.qfqday = rows;
  if (options.includeQt !== false) node.qt = { [code]: options.quote ?? qt() };
  return { code: 0, msg: '', data: { [code]: node } };
}

/** 腾讯 minute/query 分时响应。 */
function minutePayload(rows, code = 'sh600519', options = {}) {
  const node = { data: { date: options.date ?? '20261217', data: rows } };
  if (options.includeQt !== false) {
    node.qt = { [code]: options.quote ?? qt({ 4: '1500.00', 30: '20261217093500' }) };
  }
  return { code: 0, data: { [code]: node } };
}

/** 东财 fflow daykline 响应。 */
function flowPayload(klines) {
  return { rc: 0, data: { code: '600519', market: 1, name: '贵州茅台', klines } };
}

/** 东财 kline 日线响应（股票/指数同构；行 date,open,close,high,low,volume,...，前 6 列有效）。 */
function eastmoneyDailyPayload(klines, options = {}) {
  const data = { code: options.code ?? '600519', market: options.market ?? 1, name: options.name ?? '贵州茅台', klines };
  return { rc: 0, data };
}

/** 2026-12-17 实测 qfq.js 因子片段（真实日期/数值；响应原为日期降序，尾部带 base64 注释）。 */
const SINA_FACTORS_600519 = [
  ['2026-06-26', '1.0000000000000000'],
  ['2025-12-19', '1.0236675985693000'],
  ['2025-06-26', '1.0410970621031000'],
  ['1900-01-01', '8.8825126710204000'],
];
const SINA_FACTORS_300750 = [
  ['2026-08-10', '1.0000000000000000'],
  ['2026-04-22', '1.0036256834493000'],
  ['2025-08-20', '1.0193544524613000'],
  ['1900-01-01', '1.9568463393274000'],
];

function sinaRaw(day, open, high, low, close, volume) {
  return { day, open, high, low, close, volume };
}

/** 构造真实结构的 qfq.js 文本（var <code>qfq={total,data:[{d,f}]} + 尾注）。 */
function sinaQfqText(factorPairs, variable = 'sh600519qfq') {
  const data = factorPairs.map(([d, f]) => ({ d, f }));
  return `var ${variable}=${JSON.stringify({ total: data.length, data })}\n/* base64 tail */`;
}

function sinaRawResponse(rows = SINA_STOCK_RAW) {
  return jsonResponse(rows);
}

function sinaQfqResponse(factorPairs = SINA_FACTORS_600519, variable = 'sh600519qfq') {
  return new Response(sinaQfqText(factorPairs, variable), {
    status: 200,
    headers: { 'content-type': 'application/x-javascript' },
  });
}

/** 新浪真实原始日线样例（未复权；volume 单位股）：跨越 2025-12-19 除权日与 2026-06-26 因子归 1。 */
const SINA_STOCK_RAW = [
  sinaRaw('2025-12-18', '1433.500', '1438.880', '1426.110', '1431.000', '1782995'),
  sinaRaw('2025-12-19', '1410.000', '1412.450', '1401.010', '1410.000', '2650868'),
  sinaRaw('2026-06-26', '1199.000', '1199.000', '1168.100', '1168.630', '5006647'),
];
/** 对应新浪 qfq：除权日当天用新因子，OHLC /factor 后 round2，volume(股)/100=手（保留小数）。 */
const SINA_STOCK_CANDLES = [
  { date: '2025-12-18', open: 1376.91, high: 1382.08, low: 1369.81, close: 1374.51, volume: 17829.95 },
  { date: '2025-12-19', open: 1377.4, high: 1379.79, low: 1368.62, close: 1377.4, volume: 26508.68 },
  { date: '2026-06-26', open: 1199, high: 1199, low: 1168.1, close: 1168.63, volume: 50066.47 },
];
/** 新浪上证指数真实原始日线（未复权点位，volume 单位股）。 */
const SINA_INDEX_RAW = [
  sinaRaw('2025-08-21', '3770.676', '3787.981', '3757.992', '3771.099', '69155295900'),
  sinaRaw('2025-08-22', '3772.277', '3825.759', '3772.277', '3825.759', '69813627700'),
];

/** 合法的 3 根日线（日期升序：2026-12-15 / 16 / 17）。 */
const D1 = ['2026-12-15', '10.00', '10.50', '10.80', '9.90', '1000'];
const D2 = ['2026-12-16', '10.50', '10.20', '10.60', '10.10', '1200'];
const D2_LATER = ['2026-12-16', '10.50', '10.30', '10.60', '10.10', '1300'];
const D3 = ['2026-12-17', '10.20', '10.90', '11.00', '10.20', '1500', { ignorable: 'extra' }];

/** 分时 fixture：乱序 + 重复 09:31（后值覆盖）+ 累计量额回落。 */
const INTRA_ROWS = [
  '0931 1502.00 260 39052000',
  '0930 1501.00 100 15010000',
  '0932 1500.00 280 42000000',
  '0931 1502.50 300 45075000',
];

/** 东财实测 15 段资金流行。 */
const FLOW_LINE_600519 = '2026-12-16,-342136736.0,-201956.0,342338688.0,-309577888.0,-32558848.0,-8.01,-0.00,8.01,-7.25,-0.76,1514.02,-0.72,0.00,0.00';

function isoDateAt(offsetDays) {
  return new Date(Date.UTC(2025, 0, 1) + offsetDays * 86400000).toISOString().slice(0, 10);
}

function jsonResponse(body, status = 200) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(text, { status, headers: { 'content-type': 'application/json' } });
}

/** 记录每次 fetch 调用的 URL 与 options，handler 可同步/异步返回 Response 或抛错。 */
function makeFetch(handler) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, init });
    return handler(url, init, calls.length);
  };
  return { fetch, calls };
}

function assertProviderError(error, code, { retryable = false, status = null } = {}) {
  assert.ok(
    error instanceof QuantProviderError,
    '应为 QuantProviderError，实际为 ' + (error && error.name) + ': ' + (error && error.message),
  );
  assert.equal(error.name, 'QuantProviderError');
  assert.equal(error.code, code);
  assert.equal(error.retryable, retryable);
  assert.equal(error.status, status);
  assert.equal(isQuantProviderError(error), true);
  return true;
}

function assertSinaError(fn, code) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof SinaDataError, '应为 SinaDataError，实际为 ' + (error && error.name));
    assert.equal(error.name, 'SinaDataError');
    assert.equal(error.code, code);
    return true;
  });
}

// ---------------------------------------------------------------------------
// 导出面与 A 股主数据
// ---------------------------------------------------------------------------

describe('导出面与 A 股主数据', () => {
  it('QUANT_STOCKS 只含 8 支真实 A 股且仅暴露身份字段', () => {
    assert.equal(QUANT_STOCKS.length, 8);
    assert.deepEqual(
      QUANT_STOCKS.map((stock) => stock.symbol).sort(),
      ['000001', '000858', '002594', '300750', '600036', '600519', '600900', '601318'],
    );
    const names = Object.fromEntries(QUANT_STOCKS.map((stock) => [stock.symbol, stock.name]));
    assert.deepEqual(names, {
      600519: '贵州茅台',
      '000001': '平安银行',
      300750: '宁德时代',
      600036: '招商银行',
      601318: '中国平安',
      '000858': '五粮液',
      '002594': '比亚迪',
      600900: '长江电力',
    });
    const sse = QUANT_STOCKS.filter((stock) => stock.exchange === 'SSE').map((stock) => stock.symbol).sort();
    assert.deepEqual(sse, ['600036', '600519', '600900', '601318']);
    for (const stock of QUANT_STOCKS) {
      assert.deepEqual(Object.keys(stock).sort(), ['currency', 'exchange', 'name', 'sector', 'symbol']);
      assert.equal(stock.currency, 'CNY');
      assert.equal(typeof stock.sector, 'string');
      assert.ok(stock.sector.length > 0);
      assert.equal(Object.isFrozen(stock), true);
    }
  });

  it('findQuantStock 支持首尾空白并拒绝非量化代码', () => {
    const stock = findQuantStock('600519');
    assert.equal(stock.name, '贵州茅台');
    assert.equal(findQuantStock(' 600519 '), stock);
    assert.equal(findQuantStock('600000'), null);
    assert.equal(findQuantStock('AAPL'), null);
    assert.equal(findQuantStock('SH600519'), null);
    assert.equal(findQuantStock(''), null);
    assert.equal(findQuantStock(null), null);
    assert.equal(findQuantStock(600519), null);
  });

  it('tencentCode / eastmoneySecid 按交易所映射', () => {
    const sseStock = findQuantStock('600519');
    const szseStock = findQuantStock('000001');
    assert.equal(tencentCode(sseStock), 'sh600519');
    assert.equal(tencentCode(szseStock), 'sz000001');
    assert.equal(eastmoneySecid(sseStock), '1.600519');
    assert.equal(eastmoneySecid(szseStock), '0.000001');
  });

  it('URL builder 与实测上游 URL 完全一致（含腾讯 web/ifzq、新浪 raw/qfq.js 与东财 fqt=1 备用源）', () => {
    assert.equal(
      buildDailyUrl('sh600519'),
      'https://proxy.finance.qq.com/ifzqgtimg/appstock/app/fqkline/get?param=sh600519,day,,,320,qfq',
    );
    assert.equal(
      buildDailyUrl('sh000001'),
      'https://proxy.finance.qq.com/ifzqgtimg/appstock/app/fqkline/get?param=sh000001,day,,,320,qfq',
    );
    assert.equal(
      buildDailyWebUrl('sh600519'),
      'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=sh600519,day,,,320,qfq',
    );
    assert.equal(
      buildDailyWebUrl('sh000001'),
      'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=sh000001,day,,,320,qfq',
    );
    assert.equal(
      buildDailyIfzqUrl('sh600519'),
      'https://ifzq.gtimg.cn/appstock/app/fqkline/get?param=sh600519,day,,,320,qfq',
    );
    assert.equal(
      buildDailyIfzqUrl('sh000001'),
      'https://ifzq.gtimg.cn/appstock/app/fqkline/get?param=sh000001,day,,,320,qfq',
    );
    assert.equal(new URL(buildDailyIfzqUrl('sz000001')).searchParams.get('param'), 'sz000001,day,,,320,qfq');
    assert.equal(
      buildSinaKlineUrl('sh600519'),
      'https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=sh600519&scale=240&ma=no&datalen=320',
    );
    assert.equal(
      buildSinaKlineUrl('sz000001'),
      'https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=sz000001&scale=240&ma=no&datalen=320',
    );
    assert.equal(
      buildSinaKlineUrl('sh000001'),
      'https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=sh000001&scale=240&ma=no&datalen=320',
    );
    const sinaRawUrl = new URL(buildSinaKlineUrl('sh600519'));
    assert.equal(sinaRawUrl.searchParams.get('symbol'), 'sh600519');
    assert.equal(sinaRawUrl.searchParams.get('scale'), '240');
    assert.equal(sinaRawUrl.searchParams.get('ma'), 'no');
    assert.equal(sinaRawUrl.searchParams.get('datalen'), '320');
    assert.equal(
      buildSinaQfqUrl('sh600519'),
      'https://finance.sina.com.cn/realstock/company/sh600519/qfq.js',
    );
    assert.equal(
      buildSinaQfqUrl('sz300750'),
      'https://finance.sina.com.cn/realstock/company/sz300750/qfq.js',
    );
    assert.equal(buildSinaQfqUrl('sh000001'), 'https://finance.sina.com.cn/realstock/company/sh000001/qfq.js');
    assert.equal(
      buildEastmoneyDailyUrl('1.600519'),
      'https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=1.600519&ut=fa5fd1943c7b386f172d6893dbfba10b&klt=101&fqt=1&beg=20250801&end=20500101&lmt=320&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61',
    );
    assert.equal(
      buildEastmoneyDailyUrl('1.000001'),
      'https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=1.000001&ut=fa5fd1943c7b386f172d6893dbfba10b&klt=101&fqt=1&beg=20250801&end=20500101&lmt=320&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61',
    );
    const em = new URL(buildEastmoneyDailyUrl('1.600519'));
    assert.equal(em.searchParams.get('fqt'), '1', '东财日线必须真实前复权 fqt=1');
    assert.equal(em.searchParams.get('klt'), '101');
    assert.equal(em.searchParams.get('lmt'), '320');
    assert.equal(em.searchParams.get('beg'), '20250801');
    assert.equal(em.searchParams.get('end'), '20500101');
    assert.equal(
      buildIntradayUrl('sz000001'),
      'https://proxy.finance.qq.com/ifzqgtimg/appstock/app/minute/query?code=sz000001',
    );
    assert.equal(
      buildFundFlowUrl('1.600519'),
      'https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?lmt=320&klt=101&secid=1.600519&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63,f64,f65',
    );
  });

  it('providerInfo 与默认导出保持同一组对象', () => {
    assert.equal(providerInfo.daily, 'tencent');
    assert.equal(providerInfo.intraday, 'tencent');
    assert.equal(providerInfo.benchmark, 'tencent');
    assert.equal(providerInfo.fundFlow, 'eastmoney');
    assert.equal(providerDefault.createQuantProvider, createQuantProvider);
    assert.equal(providerDefault.QuantProviderError, QuantProviderError);
    assert.equal(providerDefault.isQuantProviderError, isQuantProviderError);
    assert.equal(providerDefault.QUANT_STOCKS, QUANT_STOCKS);
    assert.equal(providerDefault.providerInfo, providerInfo);
    assert.equal(Object.isFrozen(providerInfo), true);
  });

  it('QuantProviderError 字段与 isQuantProviderError 鸭子判断', () => {
    const plain = new QuantProviderError('PROVIDER_BAD_RESPONSE', '坏响应');
    assert.ok(plain instanceof Error);
    assert.equal(plain.name, 'QuantProviderError');
    assert.equal(plain.code, 'PROVIDER_BAD_RESPONSE');
    assert.equal(plain.retryable, false);
    assert.equal(plain.status, null);
    const cause = new Error('root');
    const rich = new QuantProviderError('PROVIDER_HTTP_ERROR', 'HTTP 429', { retryable: true, status: 429, cause });
    assert.equal(rich.retryable, true);
    assert.equal(rich.status, 429);
    assert.equal(rich.cause, cause);
    assert.equal(isQuantProviderError(plain), true);
    assert.equal(isQuantProviderError({ name: 'QuantProviderError', code: 'X' }), true);
    assert.equal(isQuantProviderError(new Error('x')), false);
    assert.equal(isQuantProviderError({ name: 'QuantProviderError' }), false);
    assert.equal(isQuantProviderError(null), false);
  });

  it('缺少可用 fetch 时抛 PROVIDER_FETCH_MISSING', () => {
    assert.throws(
      () => createQuantProvider({ fetch: 'not-a-function' }),
      (error) => assertProviderError(error, 'PROVIDER_FETCH_MISSING'),
    );
  });
});

// ---------------------------------------------------------------------------
// 腾讯时间戳
// ---------------------------------------------------------------------------

describe('parseTencentTimestamp', () => {
  it('合法 14 位时间戳转 ISO 8601（北京时间 +08:00）', () => {
    assert.equal(parseTencentTimestamp('20261217090000'), '2026-12-17T09:00:00+08:00');
    assert.equal(parseTencentTimestamp('20261217091100'), '2026-12-17T09:11:00+08:00');
    assert.equal(parseTencentTimestamp('20261216235959'), '2026-12-16T23:59:59+08:00');
    assert.equal(parseTencentTimestamp(20261217090000), '2026-12-17T09:00:00+08:00');
    assert.equal(parseTencentTimestamp(' 20261217090000 '), '2026-12-17T09:00:00+08:00');
    assert.equal(parseTencentTimestamp('20240229090000'), '2024-02-29T09:00:00+08:00');
  });

  it('非法长度、日期或时间返回 null', () => {
    const invalidValues = [
      null,
      undefined,
      '',
      '123',
      '2026121709000',
      '202612170900000',
      '20261301090000',
      '20260230090000',
      '20261217240000',
      '20261217096000',
      '20261217090060',
      '20261217',
      'abcdefghijklm',
    ];
    for (const value of invalidValues) {
      assert.equal(parseTencentTimestamp(value), null, '应拒绝 ' + String(value));
    }
  });
});

// ---------------------------------------------------------------------------
// 日线解析
// ---------------------------------------------------------------------------

describe('parseDailyPayload', () => {
  it('按日期升序、重复日期后值覆盖，忽略行尾额外对象', () => {
    const payload = dailyPayload([D2, D1, D3, D2_LATER]);
    const { candles, asOf } = parseDailyPayload(payload, 'sh600519');
    assert.deepEqual(candles, [
      { date: '2026-12-15', open: 10, high: 10.8, low: 9.9, close: 10.5, volume: 1000 },
      { date: '2026-12-16', open: 10.5, high: 10.6, low: 10.1, close: 10.3, volume: 1300 },
      { date: '2026-12-17', open: 10.2, high: 11, low: 10.2, close: 10.9, volume: 1500 },
    ]);
    assert.deepEqual(Object.keys(candles[0]).sort(), ['close', 'date', 'high', 'low', 'open', 'volume']);
    assert.equal(asOf, '2026-12-17T09:00:00+08:00');
  });

  it('指数只有 day 键时回退 day 数组', () => {
    const payload = dailyPayload([D1, D2, D3], 'sh000001', {
      dayOnly: true,
      quote: qt({ 1: '上证指数', 30: '20261217091100' }),
    });
    const { candles, asOf } = parseDailyPayload(payload, 'sh000001');
    assert.equal(candles.length, 3);
    assert.equal(candles[2].close, 10.9);
    assert.equal(asOf, '2026-12-17T09:11:00+08:00');
  });
  it('指数 sh000001 的 qfqday 为空数组时仍回退 day 数组', () => {
    const payload = dailyPayload([D1, D2, D3], 'sh000001', {
      qfqdayEmpty: true,
      quote: qt({ 1: '上证指数', 30: '20261217091100' }),
    });
    const { candles, asOf } = parseDailyPayload(payload, 'sh000001');
    assert.equal(candles.length, 3);
    assert.equal(candles[2].close, 10.9);
    assert.equal(asOf, '2026-12-17T09:11:00+08:00');
  });

  it('股票 qfqday 为空或缺失时拒绝回退未复权 day，抛不可重试 ProviderError', () => {
    const emptyQfq = dailyPayload([D1, D2, D3], 'sh600519', { qfqdayEmpty: true });
    assert.throws(
      () => parseDailyPayload(emptyQfq, 'sh600519'),
      (error) => assertProviderError(error, 'PROVIDER_EMPTY_DATA'),
    );
    const missingQfq = dailyPayload([D1, D2, D3], 'sh600519', { dayOnly: true });
    assert.throws(
      () => parseDailyPayload(missingQfq, 'sh600519'),
      (error) => assertProviderError(error, 'PROVIDER_BAD_RESPONSE'),
    );
    const wrongQfqType = { code: 0, data: { sh600519: { qfqday: 'oops', day: [D1, D2, D3] } } };
    assert.throws(
      () => parseDailyPayload(wrongQfqType, 'sh600519'),
      (error) => assertProviderError(error, 'PROVIDER_BAD_RESPONSE'),
    );
    // 另一个交易所的股票同样不得用 day 兜底。
    const szEmpty = dailyPayload([D1, D2, D3], 'sz000001', { qfqdayEmpty: true });
    assert.throws(
      () => parseDailyPayload(szEmpty, 'sz000001'),
      (error) => assertProviderError(error, 'PROVIDER_EMPTY_DATA'),
    );
  });

  it('超过 320 根时保留最近 320 根', () => {
    assert.equal(DAILY_BARS, 320);
    const rows = Array.from({ length: 330 }, (_, index) => [isoDateAt(index), '10', '10.5', '11', '9.5', '100']);
    const { candles } = parseDailyPayload(dailyPayload(rows), 'sh600519');
    assert.equal(candles.length, 320);
    assert.equal(candles[0].date, isoDateAt(10));
    assert.equal(candles[1].date, isoDateAt(11));
    assert.equal(candles[319].date, isoDateAt(329));
  });

  it('跳过结构、日期、数值与 OHLC 关系非法的行', () => {
    const invalidRows = [
      null,
      '2026-12-14,10,10.5,11,9.5,100',
      ['2026-12-14', '10', '10.5', '11', '9.5'],
      ['2026-02-30', '10', '10.5', '11', '9.5', '100'],
      ['2026-13-01', '10', '10.5', '11', '9.5', '100'],
      ['2026/12/14', '10', '10.5', '11', '9.5', '100'],
      ['2026-12-14', '', '10.5', '11', '9.5', '100'],
      ['2026-12-14', '-', '10.5', '11', '9.5', '100'],
      ['2026-12-14', 'abc', '10.5', '11', '9.5', '100'],
      ['2026-12-14', '10', 'NaN', '11', '9.5', '100'],
      ['2026-12-14', '10', '10.5', '11', '9.5', 'Infinity'],
      ['2026-12-14', '10', '10.5', '11', '9.5', '1e999'],
      ['2026-12-14', '-1', '10.5', '11', '9.5', '100'],
      ['2026-12-14', '10', '0', '11', '9.5', '100'],
      ['2026-12-14', '10', '-0.1', '11', '9.5', '100'],
      ['2026-12-14', '10', '10.5', '11', '-0.1', '100'],
      ['2026-12-14', '10', '10.5', '10.2', '9.5', '100'],
      ['2026-12-14', '10', '10.5', '11', '10.2', '100'],
      ['2026-12-14', '10', '10.5', '11', '9.5', '-1'],
      [null, '10', '10.5', '11', '9.5', '100'],
    ];
    const boundary = ['2026-12-14', '10', '10', '10', '10', '0'];
    const { candles } = parseDailyPayload(dailyPayload([...invalidRows, boundary]), 'sh600519');
    assert.equal(candles.length, 1);
    assert.deepEqual(candles[0], { date: '2026-12-14', open: 10, high: 10, low: 10, close: 10, volume: 0 });
  });

  it('全部非法、空数组或空 qfqday 抛 PROVIDER_EMPTY_DATA', () => {
    const cases = [
      dailyPayload([null, 'bad', ['2026-12-14', '10']]),
      dailyPayload([]),
      { code: 0, data: { sh600519: { qfqday: [], day: [] } } },
      { code: 0, data: { sh600519: { qfqday: [] } } },
    ];
    for (const payload of cases) {
      assert.throws(
        () => parseDailyPayload(payload, 'sh600519'),
        (error) => assertProviderError(error, 'PROVIDER_EMPTY_DATA'),
      );
    }
  });

  it('业务码非 0、缺 data 节点或缺少行数组抛 PROVIDER_BAD_RESPONSE', () => {
    const cases = [
      { code: -1, msg: 'bad', data: {} },
      null,
      [],
      { code: 0, data: {} },
      { code: 0, data: { sh600519: {} } },
      { code: 0, data: { sh600519: { qfqday: 'oops' } } },
      { code: '1', msg: 'bad', data: { sh600519: { qfqday: [D1] } } },
    ];
    for (const payload of cases) {
      assert.throws(
        () => parseDailyPayload(payload, 'sh600519'),
        (error) => assertProviderError(error, 'PROVIDER_BAD_RESPONSE'),
      );
    }
  });

  it('qt[30] 缺失或时间戳非法时 asOf 为 null（不伪造收盘时间）', () => {
    const withoutQt = dailyPayload([D1, D2, D3], 'sh600519', { includeQt: false });
    assert.equal(parseDailyPayload(withoutQt, 'sh600519').asOf, null);
    const emptyTime = dailyPayload([D1, D2, D3], 'sh600519', { quote: qt({ 30: '' }) });
    assert.equal(parseDailyPayload(emptyTime, 'sh600519').asOf, null);
    const badTime = dailyPayload([D1, D2, D3], 'sh600519', { quote: qt({ 30: 'not-a-timestamp' }) });
    assert.equal(parseDailyPayload(badTime, 'sh600519').asOf, null);
    const badDate = dailyPayload([D1, D2, D3], 'sh600519', { quote: qt({ 30: '20260230090000' }) });
    assert.equal(parseDailyPayload(badDate, 'sh600519').asOf, null);
    // 上证指数同样只认真实 qt[30]；缺失时 asOf 也是 null。
    const indexWithoutQt = dailyPayload([D1, D2, D3], 'sh000001', { dayOnly: true, includeQt: false });
    assert.equal(parseDailyPayload(indexWithoutQt, 'sh000001').asOf, null);
  });
});

// ---------------------------------------------------------------------------
// 东财日线解析（fallback 源）
// ---------------------------------------------------------------------------

describe('parseEastmoneyDailyPayload', () => {
  it('映射 date/open/close/high/low/volume(手)，升序去重后值覆盖，忽略尾部字段，asOf 恒 null', () => {
    const rows = [
      D2.join(','),
      D1.join(','),
      D2_LATER.join(',') + ',ignored,1,2,3,4',
      '2025-12-31,1361.98,1349.16,1365.98,1349.15,34766,0,0,0,0,0',
      D3.slice(0, 6).join(',') + ',999.5,-0.5,0.2,1.1,0.3',
    ];
    const { candles, asOf } = parseEastmoneyDailyPayload(eastmoneyDailyPayload(rows));
    assert.equal(asOf, null);
    assert.deepEqual(candles, [
      { date: '2025-12-31', open: 1361.98, high: 1365.98, low: 1349.15, close: 1349.16, volume: 34766 },
      { date: '2026-12-15', open: 10, high: 10.8, low: 9.9, close: 10.5, volume: 1000 },
      { date: '2026-12-16', open: 10.5, high: 10.6, low: 10.1, close: 10.3, volume: 1300 },
      { date: '2026-12-17', open: 10.2, high: 11, low: 10.2, close: 10.9, volume: 1500 },
    ]);
    assert.deepEqual(
      Object.keys(candles[0]).sort(),
      ['close', 'date', 'high', 'low', 'open', 'volume'],
    );
    // 真实前复权样本：2025-12-31 东财 fqt=1 与腾讯 qfq 对齐（1361.98 / 1349.16），量保持手不 ×100。
    assert.equal(candles[0].open, 1361.98);
    assert.equal(candles[0].close, 1349.16);
    assert.equal(candles[0].volume, 34766);
  });

  it('超过 320 根时保留最近 320 根', () => {
    const rows = Array.from({ length: 330 }, (_, index) => [isoDateAt(index), '10', '10.5', '11', '9.5', '100', '0', '0'].join(','));
    const { candles } = parseEastmoneyDailyPayload(eastmoneyDailyPayload(rows));
    assert.equal(candles.length, 320);
    assert.equal(candles[0].date, isoDateAt(10));
    assert.equal(candles[0].open, 10);
    assert.equal(candles[0].close, 10.5);
    assert.equal(candles[0].high, 11);
    assert.equal(candles[0].low, 9.5);
    assert.equal(candles[319].date, isoDateAt(329));
  });

  it('跳过结构、日期、数值与 OHLC 关系非法行；全部非法或空数组抛 PROVIDER_EMPTY_DATA', () => {
    const invalidRows = [
      null,
      123,
      ['2026-12-14', '10', '10.5', '11', '9.5', '100'],
      '2026-12-14,10,10.5,11,9.5',
      '2026-02-30,10,10.5,11,9.5,100',
      '2026-13-01,10,10.5,11,9.5,100',
      '2026/12/14,10,10.5,11,9.5,100',
      '2026-12-14,,10.5,11,9.5,100',
      '2026-12-14,-,10.5,11,9.5,100',
      '2026-12-14,10,NaN,11,9.5,100',
      '2026-12-14,10,10.5,11,9.5,Infinity',
      '2026-12-14,10,10.5,11,9.5,1e999',
      '2026-12-14,-1,10.5,11,9.5,100',
      '2026-12-14,10,0,11,9.5,100',
      '2026-12-14,10,10.5,10.2,9.5,100',
      '2026-12-14,10,10.5,11,10.2,100',
      '2026-12-14,10,10.5,11,9.5,-1',
      '2026-12-14,10,10.5,11,9.5,',
    ];
    const boundary = '2026-12-14,10,10,10,10,0,ignored';
    const { candles } = parseEastmoneyDailyPayload(eastmoneyDailyPayload([...invalidRows, boundary]));
    assert.equal(candles.length, 1);
    assert.deepEqual(candles[0], { date: '2026-12-14', open: 10, high: 10, low: 10, close: 10, volume: 0 });

    const badSets = [
      [],
      [null, 123, 'bad'],
      invalidRows,
    ];
    for (const klines of badSets) {
      assert.throws(
        () => parseEastmoneyDailyPayload(eastmoneyDailyPayload(klines)),
        (error) => assertProviderError(error, 'PROVIDER_EMPTY_DATA'),
      );
    }
  });

  it('rc 非 0、缺 data、klines 非数组抛 PROVIDER_BAD_RESPONSE', () => {
    const line = D1.join(',');
    const badPayloads = [
      null,
      [],
      'oops',
      { rc: 1, data: { klines: [line] } },
      { rc: 102, data: null },
      { rc: '1', data: { klines: [line] } },
      { rc: 0, data: null },
      { rc: 0 },
      { rc: 0, data: [] },
      { rc: 0, data: {} },
      { rc: 0, data: { klines: 'oops' } },
      { rc: 0, data: { klines: {} } },
    ];
    for (const payload of badPayloads) {
      assert.throws(
        () => parseEastmoneyDailyPayload(payload),
        (error) => assertProviderError(error, 'PROVIDER_BAD_RESPONSE'),
      );
    }
  });
});


// ---------------------------------------------------------------------------
// 新浪日线 helper（原始日线 / 前复权因子 / 同源换算）
// ---------------------------------------------------------------------------

describe('新浪日线 helper（原始日线、因子 ffill、指数不复权）', () => {
  it('parseSinaKlinePayload 按日期升序去重、忽略非法行，保留原始未复权价与成交股数', () => {
    const payload = [
      sinaRaw('2026-12-16', '1521.110', '1528.850', '1503.880', '1514.020', '2820869'),
      sinaRaw('2026-12-15', '1535.800', '1558.730', '1520.900', '1525.000', '3688737'),
      sinaRaw('2026-12-15', '1535.800', '1558.730', '1520.900', '1526.000', '3700001'),
      sinaRaw('2026-02-30', '1', '1', '1', '1', '1'),
      sinaRaw('2026-12-14', '1', '2', '3', '1', '1'),
      sinaRaw('2026-12-14', '1', '2', '1', '1', '-5'),
      sinaRaw('2026-12-14', '1', '2', '1', '1', '-'),
      null,
      'not-a-row',
      [],
      sinaRaw('2026-12-14', '1', '2', '0.5', '1', '100'),
    ];
    assert.deepEqual(parseSinaKlinePayload(payload), [
      { date: '2026-12-14', open: 1, high: 2, low: 0.5, close: 1, volumeShares: 100 },
      { date: '2026-12-15', open: 1535.8, high: 1558.73, low: 1520.9, close: 1526, volumeShares: 3700001 },
      { date: '2026-12-16', open: 1521.11, high: 1528.85, low: 1503.88, close: 1514.02, volumeShares: 2820869 },
    ]);
  });

  it('parseSinaKlinePayload：非数组为 SINA_BAD_RESPONSE，空或全非法为 SINA_EMPTY_DATA', () => {
    for (const payload of [null, 'not-array', {}, 123, { data: [] }]) {
      assertSinaError(() => parseSinaKlinePayload(payload), 'SINA_BAD_RESPONSE');
    }
    for (const payload of [[], [{ day: '2026-12-15' }, sinaRaw('2026-02-30', '1', '1', '1', '1', '1')]]) {
      assertSinaError(() => parseSinaKlinePayload(payload), 'SINA_EMPTY_DATA');
    }
  });

  it('parseSinaQfqFactors 解析真实 var qfq.js 文本、重复日期后值覆盖并升序', () => {
    assert.deepEqual(parseSinaQfqFactors(sinaQfqText(SINA_FACTORS_600519)), [
      { date: '1900-01-01', factor: 8.8825126710204 },
      { date: '2025-06-26', factor: 1.0410970621031 },
      { date: '2025-12-19', factor: 1.0236675985693 },
      { date: '2026-06-26', factor: 1 },
    ]);
    const deduped = parseSinaQfqFactors(sinaQfqText([
      ['2026-01-02', '2'],
      ['2025-12-19', '1.5'],
      ['2025-12-19', '1.2'],
    ], 'sz000001qfq'));
    assert.deepEqual(deduped, [
      { date: '2025-12-19', factor: 1.2 },
      { date: '2026-01-02', factor: 2 },
    ]);
  });

  it('parseSinaQfqFactors：空因子列表为 SINA_MISSING_FACTOR，坏声明/JSON/日期/因子为 SINA_BAD_RESPONSE', () => {
    assertSinaError(() => parseSinaQfqFactors(''), 'SINA_BAD_RESPONSE');
    assertSinaError(() => parseSinaQfqFactors('var sh600519qfq={"total":0,"data":[]}'), 'SINA_MISSING_FACTOR');
    const badTexts = [
      'not javascript',
      'var = {"data":[{"d":"2026-06-26","f":"1"}]}',
      'var 600519qfq={"data":[{"d":"2026-06-26","f":"1"}]}',
      'var sh600519qfq={"data":"nope"}',
      'var sh600519qfq={"data":[{"d":"2026-06-26"}]}',
    ];
    for (const text of badTexts) assertSinaError(() => parseSinaQfqFactors(text), 'SINA_BAD_RESPONSE');
    const badRecords = [
      [{ d: '2026-02-30', f: '1.0' }],
      [{ d: '2026-06-26', f: '0' }],
      [{ d: '2026-06-26', f: '-1' }],
      [{ d: '2026-06-26', f: '-' }],
      [{ d: '2026-06-26', f: '1.0' }, null],
    ];
    for (const records of badRecords) {
      assertSinaError(() => parseSinaQfqFactors(sinaQfqText(records.map((item) => [item?.d, item?.f]))), 'SINA_BAD_RESPONSE');
    }
  });

  it('parseSinaDailyPayload 股票：真实除权边界按记录日 ffill，OHLC=raw/factor round2，volume/100 保留小数', () => {
    const raw600519 = [
      sinaRaw('2025-08-21', '1453.450', '1454.990', '1443.650', '1448.250', '3089057'),
      sinaRaw('2025-08-22', '1448.880', '1464.000', '1444.770', '1463.950', '4497058'),
      ...SINA_STOCK_RAW,
    ];
    const result = parseSinaDailyPayload(raw600519, sinaQfqText(SINA_FACTORS_600519));
    assert.deepEqual(Object.keys(result).sort(), ['asOf', 'candles']);
    assert.equal(result.asOf, null);
    assert.deepEqual(result.candles, [
      { date: '2025-08-21', open: 1396.08, high: 1397.55, low: 1386.66, close: 1391.08, volume: 30890.57 },
      { date: '2025-08-22', open: 1391.69, high: 1406.21, low: 1387.74, close: 1406.16, volume: 44970.58 },
      ...SINA_STOCK_CANDLES,
    ]);

    const raw300750 = [
      sinaRaw('2026-04-21', '435.000', '450.130', '425.100', '447.600', '57774562'),
      sinaRaw('2026-04-22', '441.010', '447.970', '433.130', '436.350', '46025432'),
      sinaRaw('2026-08-07', '387.990', '388.880', '384.020', '388.070', '25519302'),
      sinaRaw('2026-08-10', '385.610', '394.620', '384.630', '393.870', '23160930'),
    ];
    const result300750 = parseSinaDailyPayload(raw300750, sinaQfqText(SINA_FACTORS_300750, 'sz300750qfq'));
    assert.equal(result300750.asOf, null);
    assert.deepEqual(result300750.candles, [
      { date: '2026-04-21', open: 426.74, high: 441.58, low: 417.03, close: 439.1, volume: 577745.62 },
      { date: '2026-04-22', open: 439.42, high: 446.35, low: 431.57, close: 434.77, volume: 460254.32 },
      { date: '2026-08-07', open: 386.59, high: 387.48, low: 382.63, close: 386.67, volume: 255193.02 },
      { date: '2026-08-10', open: 385.61, high: 394.62, low: 384.63, close: 393.87, volume: 231609.3 },
    ]);
  });

  it('parseSinaDailyPayload 指数：OHLC 原样保留（不复权）、不请求因子、volume/100 保留小数手', () => {
    const raw = [
      ...SINA_INDEX_RAW,
      sinaRaw('2026-12-17', '3608.434', '3638.814', '3606.472', '3622.139', '10005'),
    ];
    const result = parseSinaDailyPayload(raw, null, { index: true });
    assert.deepEqual(Object.keys(result).sort(), ['asOf', 'candles']);
    assert.equal(result.asOf, null);
    assert.deepEqual(result.candles, [
      { date: '2025-08-21', open: 3770.676, high: 3787.981, low: 3757.992, close: 3771.099, volume: 691552959 },
      { date: '2025-08-22', open: 3772.277, high: 3825.759, low: 3772.277, close: 3825.759, volume: 698136277 },
      { date: '2026-12-17', open: 3608.434, high: 3638.814, low: 3606.472, close: 3622.139, volume: 100.05 },
    ]);
  });

  it('parseSinaDailyPayload：缺失/坏因子不退回未复权，空 raw / 坏 raw 抛对应 SinaDataError', () => {
    assertSinaError(
      () => parseSinaDailyPayload(SINA_STOCK_RAW, 'var sh600519qfq={"total":0,"data":[]}'),
      'SINA_MISSING_FACTOR',
    );
    assertSinaError(
      () => parseSinaDailyPayload(SINA_STOCK_RAW, sinaQfqText([['2026-12-20', '1.0']])),
      'SINA_MISSING_FACTOR',
    );
    assertSinaError(() => parseSinaDailyPayload(SINA_STOCK_RAW, 'garbage'), 'SINA_BAD_RESPONSE');
    assertSinaError(() => parseSinaDailyPayload([], sinaQfqText(SINA_FACTORS_600519)), 'SINA_EMPTY_DATA');
    assertSinaError(() => parseSinaDailyPayload({ not: 'array' }, sinaQfqText(SINA_FACTORS_600519)), 'SINA_BAD_RESPONSE');
  });
});

// ---------------------------------------------------------------------------
// 分时解析
// ---------------------------------------------------------------------------

describe('parseIntradayPayload', () => {
  it('按时间升序去重并计算增量、累计、均价、昨收与 asOf', () => {
    const payload = minutePayload(INTRA_ROWS);
    const result = parseIntradayPayload(payload, 'sh600519');
    assert.equal(result.date, '2026-12-17');
    assert.equal(result.previousClose, 1500);
    assert.equal(result.asOf, '2026-12-17T09:35:00+08:00');
    assert.deepEqual(result.points, [
      {
        time: '09:30',
        price: 1501,
        cumulativeVolume: 100,
        cumulativeAmount: 15010000,
        volume: 100,
        amount: 15010000,
        averagePrice: 1501,
      },
      {
        time: '09:31',
        price: 1502.5,
        cumulativeVolume: 300,
        cumulativeAmount: 45075000,
        volume: 200,
        amount: 30065000,
        averagePrice: 1502.5,
      },
      {
        time: '09:32',
        price: 1500,
        cumulativeVolume: 280,
        cumulativeAmount: 42000000,
        volume: 0,
        amount: 0,
        averagePrice: 1500,
      },
    ]);
    assert.deepEqual(
      Object.keys(result.points[0]).sort(),
      ['amount', 'averagePrice', 'cumulativeAmount', 'cumulativeVolume', 'price', 'time', 'volume'],
    );
  });

  it('首条累计量为 0 时 averagePrice 为 null，后续增量正常', () => {
    const payload = minutePayload(['0930 10.00 0 0', '0931 10.10 5 5050'], 'sh600519', {
      quote: qt({ 4: '10.00', 30: '' }),
    });
    const result = parseIntradayPayload(payload, 'sh600519');
    assert.equal(result.points.length, 2);
    assert.deepEqual(result.points[0], {
      time: '09:30',
      price: 10,
      cumulativeVolume: 0,
      cumulativeAmount: 0,
      volume: 0,
      amount: 0,
      averagePrice: null,
    });
    assert.deepEqual(result.points[1], {
      time: '09:31',
      price: 10.1,
      cumulativeVolume: 5,
      cumulativeAmount: 5050,
      volume: 5,
      amount: 5050,
      averagePrice: 10.1,
    });
    assert.equal(result.asOf, '2026-12-17T09:31:00+08:00');
  });

  it('跳过非法分钟行；全部非法或空数组抛 PROVIDER_EMPTY_DATA', () => {
    const invalidRows = [
      123,
      '0930 10 1',
      '0930 0 1 2',
      '0930 10 -1 2',
      '0930 10 1 -2',
      '2400 10 1 2',
      '0960 10 1 2',
      '0930 abc 1 2',
      '0930 10 - 2',
      '0930 10 1 NaN',
    ];
    const { points } = parseIntradayPayload(minutePayload([...invalidRows, '0931 10.00 10 10000']), 'sh600519');
    assert.equal(points.length, 1);
    assert.equal(points[0].time, '09:31');
    assert.equal(points[0].averagePrice, 10);
    for (const rows of [invalidRows, []]) {
      assert.throws(
        () => parseIntradayPayload(minutePayload(rows), 'sh600519'),
        (error) => assertProviderError(error, 'PROVIDER_EMPTY_DATA'),
      );
    }
  });

  it('分时结构/日期/昨收异常的错误码', () => {
    const validRow = ['0930 10.00 10 10000'];
    const assertBad = (payload) => {
      assert.throws(
        () => parseIntradayPayload(payload, 'sh600519'),
        (error) => assertProviderError(error, 'PROVIDER_BAD_RESPONSE'),
      );
    };

    const withBadCode = minutePayload(validRow);
    withBadCode.code = -1;
    assertBad(withBadCode);
    assertBad(null);

    const missingNode = minutePayload(validRow);
    delete missingNode.data.sh600519;
    assertBad(missingNode);

    assertBad(minutePayload(validRow, 'sh600519', { date: '20260230' }));
    assertBad(minutePayload(validRow, 'sh600519', { date: '2026-12-17' }));

    const missingInner = minutePayload(validRow);
    delete missingInner.data.sh600519.data;
    assertBad(missingInner);

    const nonArray = minutePayload(validRow);
    nonArray.data.sh600519.data.data = 'not-an-array';
    assertBad(nonArray);

    assertBad(minutePayload(validRow, 'sh600519', { includeQt: false }));
    assertBad(minutePayload(validRow, 'sh600519', { quote: qt({ 4: '0', 30: '20261217093000' }) }));
    assertBad(minutePayload(validRow, 'sh600519', { quote: qt({ 4: '', 30: '20261217093000' }) }));

    assert.throws(
      () => parseIntradayPayload(minutePayload([]), 'sh600519'),
      (error) => assertProviderError(error, 'PROVIDER_EMPTY_DATA'),
    );
  });

  it('qt 时间戳缺失时 asOf 回退 date + 最后分钟', () => {
    const payload = minutePayload(['0930 1501.00 100 15010000'], 'sh600519', {
      quote: qt({ 4: '1500.00', 30: '' }),
    });
    const result = parseIntradayPayload(payload, 'sh600519');
    assert.equal(result.asOf, '2026-12-17T09:30:00+08:00');
  });
});

// ---------------------------------------------------------------------------
// 东财资金流解析
// ---------------------------------------------------------------------------

describe('parseFundFlowPayload', () => {
  it('金额映射正确，缺失 - 转 null 且保留该日，按日期升序去重', () => {
    const rows = [
      FLOW_LINE_600519,
      '2026-12-15,-,-,123.5,-,0',
      '2026-12-14,-1.5,2.5,-3.5,4.5,-5.5',
      '2026-12-14,-9,-9,-9,-9,-9',
    ];
    const { points } = parseFundFlowPayload(flowPayload(rows));
    assert.deepEqual(points, [
      { date: '2026-12-14', mainNet: -9, smallNet: -9, mediumNet: -9, largeNet: -9, superLargeNet: -9 },
      { date: '2026-12-15', mainNet: null, smallNet: null, mediumNet: 123.5, largeNet: null, superLargeNet: 0 },
      {
        date: '2026-12-16',
        mainNet: -342136736,
        smallNet: -201956,
        mediumNet: 342338688,
        largeNet: -309577888,
        superLargeNet: -32558848,
      },
    ]);
    assert.deepEqual(
      Object.keys(points[0]).sort(),
      ['date', 'largeNet', 'mainNet', 'mediumNet', 'smallNet', 'superLargeNet'],
    );
    assert.equal(points[1].mainNet, null);
    assert.notEqual(points[1].mainNet, 0);
  });

  it('跳过坏日期/短行/非数字金额行并忽略尾部字段；全部非法抛 EMPTY_DATA', () => {
    const invalidRows = [
      null,
      123,
      '2026-12-14,1,2,3,4',
      '2026-02-30,1,2,3,4,5',
      '2026-12-14,1,abc,3,4,5',
      '2026-12-14,1,2,3,4,5.5.5',
      '2026-12-14,1,2,3,4,NaN',
    ];
    const { points } = parseFundFlowPayload(flowPayload([...invalidRows, '2026-12-14,0,1,2,3,4,ignored,tail']));
    assert.equal(points.length, 1);
    assert.deepEqual(points[0], {
      date: '2026-12-14',
      mainNet: 0,
      smallNet: 1,
      mediumNet: 2,
      largeNet: 3,
      superLargeNet: 4,
    });
    for (const klines of [invalidRows, []]) {
      assert.throws(
        () => parseFundFlowPayload(flowPayload(klines)),
        (error) => assertProviderError(error, 'PROVIDER_EMPTY_DATA'),
      );
    }
  });

  it('rc 非 0、缺 data、klines 非数组抛 BAD_RESPONSE；空 klines 抛 EMPTY_DATA', () => {
    const line = '2026-12-14,1,2,3,4,5';
    const badPayloads = [
      null,
      [],
      { rc: 1, data: { klines: [line] } },
      { rc: 0, data: null },
      { rc: 0 },
      { rc: 0, data: {} },
      { rc: 0, data: { klines: 'oops' } },
    ];
    for (const payload of badPayloads) {
      assert.throws(
        () => parseFundFlowPayload(payload),
        (error) => assertProviderError(error, 'PROVIDER_BAD_RESPONSE'),
      );
    }
    for (const payload of [flowPayload([]), flowPayload([null, 1, '2026-12-14,1,2,3'])]) {
      assert.throws(
        () => parseFundFlowPayload(payload),
        (error) => assertProviderError(error, 'PROVIDER_EMPTY_DATA'),
      );
    }
  });
});

// ---------------------------------------------------------------------------
// createQuantProvider：成功路径与 URL 映射
// ---------------------------------------------------------------------------

describe('createQuantProvider · 成功路径与 URL 映射', () => {
  it('fetchDaily 请求实测日线 URL 并返回契约字段（无 fetchedAt）', async () => {
    const payload = dailyPayload([D1, D2, D3], 'sh600519', { quote: qt({ 30: '20261217091100' }) });
    const { fetch, calls } = makeFetch(() => jsonResponse(payload));
    const provider = createQuantProvider({ fetch, timeoutMs: 1000, retries: 0 });
    const result = await provider.fetchDaily('600519');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, buildDailyUrl('sh600519'));
    assert.ok(calls[0].init.signal instanceof AbortSignal);
    assert.equal(calls[0].init.signal.aborted, false);
    assert.equal(calls[0].init.headers.Referer, 'https://gu.qq.com/');
    assert.deepEqual(Object.keys(result).sort(), ['adjustment', 'asOf', 'candles', 'provider', 'stock']);
    assert.equal(result.provider, 'tencent');
    assert.equal(result.adjustment, 'qfq');
    assert.equal(result.asOf, '2026-12-17T09:11:00+08:00');
    assert.deepEqual(result.stock, findQuantStock('600519'));
    assert.equal(result.candles.length, 3);
    assert.equal(Object.hasOwn(result, 'fetchedAt'), false);
  });

  it('fetchIntraday 请求分时 URL 并返回分时结构', async () => {
    const { fetch, calls } = makeFetch(() => jsonResponse(minutePayload(INTRA_ROWS)));
    const provider = createQuantProvider({ fetch, timeoutMs: 1000, retries: 0 });
    const result = await provider.fetchIntraday('600519');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, buildIntradayUrl('sh600519'));
    assert.deepEqual(Object.keys(result).sort(), ['asOf', 'date', 'points', 'previousClose', 'provider', 'stock']);
    assert.equal(result.stock.symbol, '600519');
    assert.equal(result.date, '2026-12-17');
    assert.equal(result.previousClose, 1500);
    assert.equal(result.provider, 'tencent');
    assert.equal(result.asOf, '2026-12-17T09:35:00+08:00');
    assert.equal(result.points.length, 3);
    assert.equal(Object.hasOwn(result, 'fetchedAt'), false);
  });

  it('fetchBenchmark 固定 sh000001，day 回退，name 固定上证指数，adjustment=none', async () => {
    const payload = dailyPayload([D1, D2, D3], 'sh000001', {
      dayOnly: true,
      quote: qt({ 1: '上证指数', 30: '20261217091100' }),
    });
    const { fetch, calls } = makeFetch(() => jsonResponse(payload));
    const provider = createQuantProvider({ fetch, timeoutMs: 1000, retries: 0 });
    const result = await provider.fetchBenchmark();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, buildDailyUrl('sh000001'));
    assert.deepEqual(Object.keys(result).sort(), ['adjustment', 'asOf', 'candles', 'name', 'provider', 'symbol']);
    assert.equal(result.symbol, '000001');
    assert.equal(result.name, '上证指数');
    assert.equal(result.provider, 'tencent');
    assert.equal(result.adjustment, 'none');
    assert.equal(result.asOf, '2026-12-17T09:11:00+08:00');
    assert.equal(result.candles.length, 3);
    assert.equal(Object.hasOwn(result, 'stock'), false);
    assert.equal(Object.hasOwn(result, 'fetchedAt'), false);
  });

  it('fetchBenchmark 在 qfqday 为空数组时仍允许 day 回退', async () => {
    const payload = dailyPayload([D1, D2, D3], 'sh000001', {
      qfqdayEmpty: true,
      quote: qt({ 1: '上证指数', 30: '20261217091100' }),
    });
    const { fetch, calls } = makeFetch(() => jsonResponse(payload));
    const provider = createQuantProvider({ fetch, timeoutMs: 1000, retries: 0 });
    const result = await provider.fetchBenchmark();
    assert.equal(calls.length, 1);
    assert.equal(result.symbol, '000001');
    assert.equal(result.adjustment, 'none');
    assert.equal(result.candles.length, 3);
    assert.equal(result.candles[2].close, 10.9);
    assert.equal(result.asOf, '2026-12-17T09:11:00+08:00');
  });

  it('fetchDaily 在股票 qfqday 为空/缺失但有 day 时不伪装 qfq，立即回退腾讯 web 的 qfq 数据', async () => {
    const unadjusted = ['2026-12-16', '1448.88', '1463.95', '1464.00', '1444.77', '44971'];
    const cases = [
      ['空 qfqday + 有 day', dailyPayload([unadjusted], 'sh600519', { qfqdayEmpty: true })],
      ['缺 qfqday + 有 day', dailyPayload([unadjusted], 'sh600519', { dayOnly: true })],
    ];
    for (const [label, primaryPayload] of cases) {
      const { fetch, calls } = makeFetch((url) => {
        if (url === buildDailyUrl('sh600519')) return jsonResponse(primaryPayload);
        if (url === buildDailyWebUrl('sh600519')) return jsonResponse(dailyPayload([D1, D2, D3], 'sh600519'));
        throw new Error('Unexpected URL: ' + url);
      });
      const provider = createQuantProvider({ fetch, timeoutMs: 1000, retries: 2 });
      const result = await provider.fetchDaily('600519');
      assert.equal(calls.length, 2, label + ' 应直接回退、不重试同源');
      assert.deepEqual(calls.map((call) => call.url), [buildDailyUrl('sh600519'), buildDailyWebUrl('sh600519')]);
      assert.equal(result.provider, 'tencent');
      assert.equal(result.adjustment, 'qfq');
      assert.equal(result.candles.length, 3, label);
      assert.equal(result.candles[0].close, 10.5, label + ' 必须返回 web 的前复权值，不能用未复权 day 冒充');
      assert.notEqual(result.candles[0].close, 1463.95);
    }
  });

  it('fetchDaily 在 qt[30] 缺失时返回 asOf:null，仍保留契约字段', async () => {
    const payload = dailyPayload([D1, D2, D3], 'sh600519', { includeQt: false });
    const { fetch, calls } = makeFetch(() => jsonResponse(payload));
    const provider = createQuantProvider({ fetch, timeoutMs: 1000, retries: 0 });
    const result = await provider.fetchDaily('600519');
    assert.equal(calls.length, 1);
    assert.deepEqual(Object.keys(result).sort(), ['adjustment', 'asOf', 'candles', 'provider', 'stock']);
    assert.equal(Object.hasOwn(result, 'asOf'), true);
    assert.equal(result.asOf, null);
    assert.equal(result.candles.length, 3);
    assert.equal(result.adjustment, 'qfq');
  });

  it('fetchFundFlow 使用东财 secid（沪 1. / 深 0.），asOf 恒为 null', async () => {
    const { fetch, calls } = makeFetch(() => jsonResponse(flowPayload([FLOW_LINE_600519])));
    const provider = createQuantProvider({ fetch, timeoutMs: 1000, retries: 0 });
    const result = await provider.fetchFundFlow('600519');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, buildFundFlowUrl('1.600519'));
    assert.deepEqual(Object.keys(result).sort(), ['asOf', 'points', 'provider']);
    assert.equal(result.asOf, null);
    assert.equal(result.provider, 'eastmoney');
    assert.equal(Object.hasOwn(result, 'fetchedAt'), false);
    assert.deepEqual(result.points, [
      {
        date: '2026-12-16',
        mainNet: -342136736,
        smallNet: -201956,
        mediumNet: 342338688,
        largeNet: -309577888,
        superLargeNet: -32558848,
      },
    ]);

    const second = makeFetch(() => jsonResponse(flowPayload([FLOW_LINE_600519])));
    const provider2 = createQuantProvider({ fetch: second.fetch, retries: 0, timeoutMs: 1000 });
    await provider2.fetchFundFlow('000001');
    assert.equal(second.calls[0].url, buildFundFlowUrl('0.000001'));
  });

  it('8 支真实 A 股根据交易所映射到正确代码并可获取日线', async () => {
    const seen = [];
    const { fetch } = makeFetch((url) => {
      const code = new URL(url).searchParams.get('param').split(',')[0];
      seen.push(code);
      return jsonResponse(dailyPayload([D1, D2, D3], code));
    });
    const provider = createQuantProvider({ fetch, retries: 0, timeoutMs: 1000 });
    for (const stock of QUANT_STOCKS) {
      const result = await provider.fetchDaily(stock.symbol);
      assert.equal(result.stock.symbol, stock.symbol);
      assert.equal(result.candles.length, 3);
    }
    assert.deepEqual(
      seen,
      QUANT_STOCKS.map((stock) => (stock.exchange === 'SSE' ? 'sh' : 'sz') + stock.symbol),
    );
    assert.equal(seen.filter((code) => code.startsWith('sh')).length, 4);
  });

  it('未知或非法股票代码不发请求，抛 PROVIDER_UNKNOWN_SYMBOL', async () => {
    const { fetch, calls } = makeFetch(() => {
      throw new Error('不应发起请求');
    });
    const provider = createQuantProvider({ fetch, retries: 3, timeoutMs: 1000 });
    const invalidSymbols = ['600000', 'AAPL', 'SH600519', '', '  ', null, undefined, 600519, '60051'];
    for (const symbol of invalidSymbols) {
      await assert.rejects(provider.fetchDaily(symbol), (error) =>
        assertProviderError(error, 'PROVIDER_UNKNOWN_SYMBOL'),
      );
      await assert.rejects(provider.fetchIntraday(symbol), (error) =>
        assertProviderError(error, 'PROVIDER_UNKNOWN_SYMBOL'),
      );
      await assert.rejects(provider.fetchFundFlow(symbol), (error) =>
        assertProviderError(error, 'PROVIDER_UNKNOWN_SYMBOL'),
      );
    }
    assert.equal(calls.length, 0);
  });
});

// ---------------------------------------------------------------------------
// createQuantProvider：重试、超时与取消
// ---------------------------------------------------------------------------

describe('createQuantProvider · 重试、超时与取消', () => {
  it('单源（分时）HTTP 503 后重试成功（默认 retries=1）', async () => {
    const { fetch, calls } = makeFetch((url, init, call) =>
      call === 1 ? new Response('upstream busy', { status: 503 }) : jsonResponse(minutePayload(INTRA_ROWS)),
    );
    const provider = createQuantProvider({ fetch, timeoutMs: 1000 });
    const result = await provider.fetchIntraday('600519');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, calls[1].url);
    assert.equal(calls[0].url, buildIntradayUrl('sh600519'));
    assert.equal(result.points.length, 3);
  });

  it('429 与 5xx 可重试，重试耗尽抛最后一次 PROVIDER_HTTP_ERROR', async () => {
    const tooMany = makeFetch(() => new Response('slow down', { status: 429 }));
    const provider429 = createQuantProvider({ fetch: tooMany.fetch, retries: 0, timeoutMs: 1000 });
    await assert.rejects(provider429.fetchIntraday('600519'), (error) =>
      assertProviderError(error, 'PROVIDER_HTTP_ERROR', { retryable: true, status: 429 }),
    );
    assert.equal(tooMany.calls.length, 1);

    const unavailable = makeFetch(() => new Response('down', { status: 500 }));
    const provider500 = createQuantProvider({ fetch: unavailable.fetch, retries: 2, timeoutMs: 1000 });
    await assert.rejects(provider500.fetchIntraday('600519'), (error) =>
      assertProviderError(error, 'PROVIDER_HTTP_ERROR', { retryable: true, status: 500 }),
    );
    assert.equal(unavailable.calls.length, 3);

    const badGateway = makeFetch(() => new Response('bad gateway', { status: 502 }));
    const provider502 = createQuantProvider({ fetch: badGateway.fetch, retries: 1, timeoutMs: 1000 });
    await assert.rejects(provider502.fetchIntraday('600519'), (error) =>
      assertProviderError(error, 'PROVIDER_HTTP_ERROR', { retryable: true, status: 502 }),
    );
    assert.equal(badGateway.calls.length, 2);
  });

  it('404 / 400 等其余 4xx 不重试', async () => {
    for (const status of [400, 401, 403, 404, 422]) {
      const { fetch, calls } = makeFetch(() => new Response('client error', { status }));
      const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 1000 });
      await assert.rejects(provider.fetchIntraday('600519'), (error) =>
        assertProviderError(error, 'PROVIDER_HTTP_ERROR', { retryable: false, status }),
      );
      assert.equal(calls.length, 1);
    }
  });

  it('retries 配置：0 不重试，2 最多请求 3 次；非法负值使用默认 1', async () => {
    for (const [retries, expectedCalls] of [[0, 1], [2, 3]]) {
      const { fetch, calls } = makeFetch(() => new Response('down', { status: 500 }));
      const provider = createQuantProvider({ fetch, retries, timeoutMs: 1000 });
      await assert.rejects(provider.fetchIntraday('600519'), (error) =>
        assertProviderError(error, 'PROVIDER_HTTP_ERROR', { retryable: true, status: 500 }),
      );
      assert.equal(calls.length, expectedCalls);
    }
    const defaulted = makeFetch(() => new Response('down', { status: 500 }));
    const provider = createQuantProvider({ fetch: defaulted.fetch, retries: -3, timeoutMs: 1000 });
    await assert.rejects(provider.fetchIntraday('600519'), (error) =>
      assertProviderError(error, 'PROVIDER_HTTP_ERROR', { retryable: true, status: 500 }),
    );
    assert.equal(defaulted.calls.length, 2);
  });

  it('单源（分时）网络错误 retryable 并重试，第二次成功返回数据', async () => {
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) throw new TypeError('fetch failed');
      return jsonResponse(minutePayload(INTRA_ROWS));
    });
    const provider = createQuantProvider({ fetch, timeoutMs: 1000 });
    const result = await provider.fetchIntraday('600519');
    assert.equal(calls.length, 2);
    assert.equal(result.points.length, 3);
  });

  it('持续网络错误重试耗尽抛 PROVIDER_NETWORK_ERROR(retryable=true)', async () => {
    const { fetch, calls } = makeFetch(() => {
      throw new TypeError('fetch failed');
    });
    const provider = createQuantProvider({ fetch, timeoutMs: 1000 });
    await assert.rejects(provider.fetchIntraday('600519'), (error) =>
      assertProviderError(error, 'PROVIDER_NETWORK_ERROR', { retryable: true }),
    );
    assert.equal(calls.length, 2);
  });

  it('坏 JSON / 空响应体 / 非法响应对象 / 上游业务错误码不重试', async () => {
    const scenarios = [
      ['坏 JSON', () => new Response('<html>bad gate</html>', { status: 200 }), 'PROVIDER_BAD_RESPONSE'],
      ['空响应体', () => new Response('', { status: 200 }), 'PROVIDER_BAD_RESPONSE'],
      ['非法响应对象', () => ({}), 'PROVIDER_BAD_RESPONSE'],
      ['缺响应体读取方法', () => ({ ok: true, status: 200 }), 'PROVIDER_BAD_RESPONSE'],
      ['上游业务码非 0', () => jsonResponse({ code: -1, msg: 'bad', data: {} }), 'PROVIDER_BAD_RESPONSE'],
      ['上游缺少 data[code]', () => jsonResponse({ code: 0, data: {} }), 'PROVIDER_BAD_RESPONSE'],
    ];
    for (const [label, makeResponse, code] of scenarios) {
      const { fetch, calls } = makeFetch(makeResponse);
      const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 1000 });
      await assert.rejects(
        provider.fetchIntraday('600519'),
        (error) => assertProviderError(error, code),
        label,
      );
      assert.equal(calls.length, 1, label);
    }
  });

  it('单源（分时）上游空数据 EMPTY_DATA 不重试', async () => {
    const { fetch, calls } = makeFetch(() => jsonResponse(minutePayload([])));
    const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 1000 });
    await assert.rejects(provider.fetchIntraday('600519'), (error) =>
      assertProviderError(error, 'PROVIDER_EMPTY_DATA'),
    );
    assert.equal(calls.length, 1);
  });

  it('超时：fetch 响应 abort 时抛 PROVIDER_TIMEOUT(retryable=true)', async () => {
    const { fetch, calls } = makeFetch(
      (url, init) =>
        new Promise((resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(init.signal.reason ?? new Error('aborted')), {
            once: true,
          });
        }),
    );
    const provider = createQuantProvider({ fetch, timeoutMs: 25, retries: 0 });
    const started = Date.now();
    await assert.rejects(provider.fetchIntraday('600519'), (error) =>
      assertProviderError(error, 'PROVIDER_TIMEOUT', { retryable: true }),
    );
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 15, '超时不应过早触发：' + elapsed + 'ms');
    assert.ok(elapsed < 2000, '超时耗时过长：' + elapsed + 'ms');
    assert.equal(calls.length, 1);
  });

  it('超时：fetch 忽略 signal 时仍由 guard 定时抛 PROVIDER_TIMEOUT', async () => {
    const { fetch, calls } = makeFetch(() => new Promise(() => {}));
    const provider = createQuantProvider({ fetch, timeoutMs: 20, retries: 0 });
    const started = Date.now();
    await assert.rejects(provider.fetchIntraday('600519'), (error) =>
      assertProviderError(error, 'PROVIDER_TIMEOUT', { retryable: true }),
    );
    assert.ok(Date.now() - started < 2000);
    assert.equal(calls.length, 1);
  });

  it('单源读取响应体阶段卡住同样按超时处理', async () => {
    const { fetch, calls } = makeFetch(() => ({ ok: true, status: 200, text: () => new Promise(() => {}) }));
    const provider = createQuantProvider({ fetch, timeoutMs: 20, retries: 0 });
    await assert.rejects(provider.fetchIntraday('600519'), (error) =>
      assertProviderError(error, 'PROVIDER_TIMEOUT', { retryable: true }),
    );
    assert.equal(calls.length, 1);
  });

  it('单源（分时）超时后自动重试，第二次成功则返回数据', async () => {
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) return new Promise(() => {});
      return jsonResponse(minutePayload(INTRA_ROWS));
    });
    const provider = createQuantProvider({ fetch, timeoutMs: 20, retries: 1 });
    const result = await provider.fetchIntraday('600519');
    assert.equal(calls.length, 2);
    assert.equal(result.points.length, 3);
  });

  it('外部 signal 取消：抛 PROVIDER_ABORTED 且不重试', async () => {
    const controller = new AbortController();
    const { fetch, calls } = makeFetch(
      (url, init) =>
        new Promise((resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(init.signal.reason ?? new Error('aborted')), {
            once: true,
          });
        }),
    );
    const provider = createQuantProvider({ fetch, timeoutMs: 1000, retries: 2 });
    const pending = provider.fetchDaily('600519', { signal: controller.signal });
    setTimeout(() => controller.abort(new Error('user cancel')), 15);
    await assert.rejects(pending, (error) => assertProviderError(error, 'PROVIDER_ABORTED'));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].init.signal.aborted, true);
  });

  it('已取消的 signal 不发请求，直接抛 PROVIDER_ABORTED', async () => {
    const controller = new AbortController();
    controller.abort();
    const { fetch, calls } = makeFetch(() => {
      throw new Error('不应发起请求');
    });
    const provider = createQuantProvider({ fetch, timeoutMs: 1000, retries: 2 });
    await assert.rejects(provider.fetchDaily('600519', { signal: controller.signal }), (error) =>
      assertProviderError(error, 'PROVIDER_ABORTED'),
    );
    await assert.rejects(provider.fetchBenchmark({ signal: controller.signal }), (error) =>
      assertProviderError(error, 'PROVIDER_ABORTED'),
    );
    await assert.rejects(provider.fetchIntraday('600519', { signal: controller.signal }), (error) =>
      assertProviderError(error, 'PROVIDER_ABORTED'),
    );
    await assert.rejects(provider.fetchFundFlow('600519', { signal: controller.signal }), (error) =>
      assertProviderError(error, 'PROVIDER_ABORTED'),
    );
    assert.equal(calls.length, 0);
  });
});

// ---------------------------------------------------------------------------
// 日线/指数顺序回退：腾讯 proxy → 腾讯 web → 腾讯 ifzq → 新浪（qfq.js）→ 东财（fqt=1）
// ---------------------------------------------------------------------------

describe('createQuantProvider · 日线/指数顺序回退（腾讯 proxy → 腾讯 web → 腾讯 ifzq → 新浪 → 东财）', () => {
  /** 腾讯 web 备用源返回的不同于 proxy 的 2 根日线（用于确认结果来自备用源而非拼接）。 */
  const WEB_ROWS = [
    ['2026-12-15', '20.00', '20.50', '20.80', '19.90', '2000'],
    ['2026-12-16', '20.50', '20.60', '20.90', '20.10', '2100'],
  ];
  /** 腾讯 ifzq 独立主机备用源返回的 3 根日线（收盘/成交量均不同于 proxy/web，便于确认来源）。 */
  const IFZQ_ROWS = [
    ['2026-12-14', '30.00', '30.50', '30.80', '29.90', '3000'],
    ['2026-12-15', '30.50', '31.00', '31.20', '30.10', '3100'],
    ['2026-12-16', '31.00', '31.50', '31.80', '30.90', '3200'],
  ];
  /** 东财前复权日线：乱序、重复日期后者覆盖、含负成交量/高低于收盘等非法行。 */
  const EM_ROWS = [
    '2026-12-17,105.50,106.00,108.00,104.00,2222,0,0,0,0,0',
    '2026-12-16,100.00,105.00,110.00,99.00,12345,0,0,0,0,0',
    '2026-12-16,100.00,105.50,110.00,99.00,13000,0,0,0,0,0',
    '2026-12-14,100.00,101.00,102.00,99.00,-1,0,0,0,0,0',
    '2026-12-13,100.00,105.00,104.00,99.00,100,0,0,0,0,0',
  ];
  const EM_CANDLES = [
    { date: '2026-12-16', open: 100, high: 110, low: 99, close: 105.5, volume: 13000 },
    { date: '2026-12-17', open: 105.5, high: 108, low: 104, close: 106, volume: 2222 },
  ];
  /** 新浪指数原始日线：OHLC 三点小数原样保留、不复权，volume(股)/100=手。 */
  const SINA_INDEX_CANDLES = [
    {
      date: '2025-08-21',
      open: 3770.676,
      high: 3787.981,
      low: 3757.992,
      close: 3771.099,
      volume: 691552959,
    },
    {
      date: '2025-08-22',
      open: 3772.277,
      high: 3825.759,
      low: 3772.277,
      close: 3825.759,
      volume: 698136277,
    },
  ];
  const DAILY_KEYS = ['adjustment', 'asOf', 'candles', 'provider', 'stock'];
  const BENCHMARK_KEYS = ['adjustment', 'asOf', 'candles', 'name', 'provider', 'symbol'];

  const STOCK_TENCENT_URLS = [
    buildDailyUrl('sh600519'),
    buildDailyWebUrl('sh600519'),
    buildDailyIfzqUrl('sh600519'),
  ];
  const SINA_STOCK_URLS = [buildSinaKlineUrl('sh600519'), buildSinaQfqUrl('sh600519')];
  /** 股票到新浪成功：腾讯三源 + 新浪同源两请求（raw、qfq.js）。 */
  const STOCK_URLS_THROUGH_SINA = [...STOCK_TENCENT_URLS, ...SINA_STOCK_URLS];
  /** 股票五源全链：再追加东财（共六次请求）。 */
  const STOCK_ALL_URLS = [...STOCK_URLS_THROUGH_SINA, buildEastmoneyDailyUrl('1.600519')];

  const BENCHMARK_TENCENT_URLS = [
    buildDailyUrl('sh000001'),
    buildDailyWebUrl('sh000001'),
    buildDailyIfzqUrl('sh000001'),
  ];
  const SINA_INDEX_URL = buildSinaKlineUrl('sh000001');
  /** 指数到新浪成功：腾讯三源 + 新浪仅原始日线一次。 */
  const BENCHMARK_URLS_THROUGH_SINA = [...BENCHMARK_TENCENT_URLS, SINA_INDEX_URL];
  /** 指数五源全链：再追加东财（共五次请求）。 */
  const BENCHMARK_ALL_URLS = [...BENCHMARK_URLS_THROUGH_SINA, buildEastmoneyDailyUrl('1.000001')];

  /** 固定的腾讯三源故障响应；新浪/东财的调用序号依次为 4（及 5）。 */
  function tencentFailure(call) {
    if (call === 1) return new Response('proxy unavailable', { status: 503 });
    if (call === 2) return new Response('web unavailable', { status: 502 });
    if (call === 3) return new Response('ifzq unavailable', { status: 500 });
    return null;
  }

  it('腾讯 proxy HTTP 501 立即回退腾讯 web（不重试同源），结果字段与来源正确', async () => {
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) return new Response('bad gateway', { status: 501 });
      return jsonResponse(dailyPayload(WEB_ROWS));
    });
    const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 1000 });
    const result = await provider.fetchDaily('600519');
    assert.deepEqual(calls.map((item) => item.url), [buildDailyUrl('sh600519'), buildDailyWebUrl('sh600519')]);
    assert.equal(calls[0].init.headers.Referer, 'https://gu.qq.com/');
    assert.deepEqual(Object.keys(result).sort(), DAILY_KEYS);
    assert.equal(result.provider, 'tencent');
    assert.equal(result.adjustment, 'qfq');
    assert.equal(result.stock.symbol, '600519');
    assert.equal(result.asOf, '2026-12-17T09:00:00+08:00');
    assert.deepEqual(result.candles, [
      { date: '2026-12-15', open: 20, high: 20.8, low: 19.9, close: 20.5, volume: 2000 },
      { date: '2026-12-16', open: 20.5, high: 20.9, low: 20.1, close: 20.6, volume: 2100 },
    ]);
    assert.equal(Object.hasOwn(result, 'fetchedAt'), false);
  });

  it('腾讯 proxy 网络错误/坏 JSON/业务码/缺 qfqday/全部非法行均立即回退腾讯 web', async () => {
    const scenarios = [
      ['网络错误', () => { throw new TypeError('fetch failed'); }],
      ['坏 JSON', () => new Response('{not valid json', { status: 200 })],
      ['上游业务码非 0', () => jsonResponse({ code: -1, msg: 'bad', data: {} })],
      ['股票只有未复权 day、缺 qfqday', () => jsonResponse(dailyPayload([D1], 'sh600519', { dayOnly: true }))],
      ['全部 K 线非法', () => jsonResponse(dailyPayload([
        ['2026-12-15', '10', '9', '8', '11', '100'],
        ['2026-13-01', '10', '10', '10', '10', '100'],
      ]))],
    ];
    for (const [label, firstAttempt] of scenarios) {
      const { fetch, calls } = makeFetch((url, init, call) =>
        call === 1 ? firstAttempt() : jsonResponse(dailyPayload(WEB_ROWS)),
      );
      const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 1000 });
      const result = await provider.fetchDaily('600519');
      assert.deepEqual(calls.map((item) => item.url), [buildDailyUrl('sh600519'), buildDailyWebUrl('sh600519')], label);
      assert.equal(result.provider, 'tencent', label);
      assert.equal(result.adjustment, 'qfq', label);
      assert.equal(result.candles.length, 2, label);
      assert.equal(result.candles[0].close, 20.5, label);
      assert.equal(typeof result.asOf, 'string', label);
    }
  });

  it('腾讯 proxy 与 web 均失败后回退 ifzq 独立主机：股票取非空 qfqday，不请求新浪/东财', async () => {
    const payload = dailyPayload(IFZQ_ROWS, 'sh600519', { quote: qt({ 30: '20261217104513' }) });
    payload.data.sh600519.day = [['2026-12-16', '99.00', '99.50', '99.80', '98.00', '100']];
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) return new Response('bad gateway', { status: 501 });
      if (call === 2) return new Response('server error', { status: 500 });
      return jsonResponse(payload);
    });
    const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 1000 });
    const result = await provider.fetchDaily('600519');
    assert.deepEqual(calls.map((item) => item.url), STOCK_TENCENT_URLS);
    assert.equal(calls[2].init.headers.Referer, 'https://gu.qq.com/');
    assert.deepEqual(Object.keys(result).sort(), DAILY_KEYS);
    assert.equal(result.provider, 'tencent');
    assert.equal(result.adjustment, 'qfq');
    assert.equal(result.stock.symbol, '600519');
    assert.equal(result.asOf, '2026-12-17T10:45:13+08:00');
    assert.deepEqual(result.candles, [
      { date: '2026-12-14', open: 30, high: 30.8, low: 29.9, close: 30.5, volume: 3000 },
      { date: '2026-12-15', open: 30.5, high: 31.2, low: 30.1, close: 31, volume: 3100 },
      { date: '2026-12-16', open: 31, high: 31.8, low: 30.9, close: 31.5, volume: 3200 },
    ]);
    assert.equal(result.candles[0].close, 30.5, '必须取 ifzq 的 qfqday，不能取未复权 day=99.50');
    assert.equal(Object.hasOwn(result, 'fetchedAt'), false);
  });

  it('腾讯三源均失败后回退新浪：股票 raw+qfq.js 同源换算，provider=sina/adjustment=qfq/asOf:null', async () => {
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) return new Response('bad gateway', { status: 503 });
      if (call === 2) return new Response('bad gateway', { status: 502 });
      if (call === 3) throw new TypeError('fetch failed');
      if (call === 4) return sinaRawResponse();
      if (call === 5) return sinaQfqResponse();
      throw new Error('unexpected extra request');
    });
    const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 1000 });
    const result = await provider.fetchDaily('600519');
    assert.deepEqual(calls.map((item) => item.url), STOCK_URLS_THROUGH_SINA);
    for (const index of [3, 4]) {
      assert.equal(calls[index].init.headers.Referer, 'https://finance.sina.com.cn/', '新浪请求 ' + (index + 1));
      assert.equal(typeof calls[index].init.headers['User-Agent'], 'string');
      assert.equal(calls[index].init.signal instanceof AbortSignal, true);
    }
    assert.deepEqual(Object.keys(result).sort(), DAILY_KEYS);
    assert.equal(result.provider, 'sina');
    assert.equal(result.adjustment, 'qfq');
    assert.equal(result.asOf, null);
    assert.equal(result.stock.symbol, '600519');
    assert.deepEqual(result.candles, SINA_STOCK_CANDLES);
    assert.equal(result.candles[0].close, 1374.51, '除权日按记录日新因子，未复权原价 raw=1431 不得直接泄露');
    assert.equal(result.candles[0].volume, 17829.95, 'volume(股)/100=手，保留小数');
    assert.equal(Object.hasOwn(result, 'fetchedAt'), false);
  });

  it('ifzq 网络错误/坏 JSON/业务码/缺或空 qfqday/全部非法行均立即回退新浪，不重试同源', async () => {
    const unadjusted = ['2026-12-16', '1448.88', '1463.95', '1464.00', '1444.77', '44971'];
    const scenarios = [
      ['网络错误', () => { throw new TypeError('fetch failed'); }],
      ['坏 JSON', () => new Response('{oops', { status: 200 })],
      ['上游业务码非 0', () => jsonResponse({ code: -1, msg: 'bad', data: {} })],
      ['股票缺 qfqday 仅有未复权 day', () => jsonResponse(dailyPayload([unadjusted], 'sh600519', { dayOnly: true }))],
      ['股票 qfqday 为空数组', () => jsonResponse(dailyPayload([unadjusted], 'sh600519', { qfqdayEmpty: true }))],
      ['全部 K 线非法', () => jsonResponse(dailyPayload([['2026-12-16', '10', '9', '8', '11', '100']], 'sh600519'))],
    ];
    for (const [label, thirdAttempt] of scenarios) {
      const { fetch, calls } = makeFetch((url, init, call) => {
        if (call === 1) return new Response('bad gateway', { status: 503 });
        if (call === 2) return new Response('bad gateway', { status: 502 });
        if (call === 3) return thirdAttempt();
        if (call === 4) return sinaRawResponse();
        if (call === 5) return sinaQfqResponse();
        throw new Error('unexpected extra request');
      });
      const provider = createQuantProvider({ fetch, retries: 3, timeoutMs: 1000 });
      const result = await provider.fetchDaily('600519');
      assert.deepEqual(calls.map((item) => item.url), STOCK_URLS_THROUGH_SINA, label);
      assert.equal(result.provider, 'sina', label);
      assert.equal(result.adjustment, 'qfq', label);
      assert.equal(result.asOf, null, label);
      assert.deepEqual(result.candles, SINA_STOCK_CANDLES, label);
      assert.equal(Object.hasOwn(result, 'fetchedAt'), false, label);
    }
  });

  it('新浪原始日线失败（HTTP/网络/坏 JSON/坏结构/空或全非法数据）→ 东财，仍每源一次', async () => {
    const rawFailures = [
      ['HTTP 503', () => new Response('sina raw unavailable', { status: 503 })],
      ['网络错误', () => { throw new TypeError('fetch failed'); }],
      ['坏 JSON', () => new Response('{broken', { status: 200 })],
      ['响应结构非数组', () => jsonResponse({ data: [] })],
      ['空数组', () => jsonResponse([])],
      ['全部行非法', () => jsonResponse([
        sinaRaw('2025-12-18', 'bad', '1438.88', '1426.11', '1431', '1782995'),
        { day: '2025-12-19', open: '1410', high: '1412', low: '1401', close: '1410', volume: '-1' },
      ])],
    ];
    for (const [label, rawAttempt] of rawFailures) {
      const { fetch, calls } = makeFetch((url, init, call) => {
        if (call === 1) return new Response('proxy', { status: 503 });
        if (call === 2) return new Response('web', { status: 502 });
        if (call === 3) return new Response('ifzq', { status: 500 });
        if (call === 4) return rawAttempt();
        if (call === 5) return sinaQfqResponse();
        if (call === 6) return jsonResponse(eastmoneyDailyPayload(EM_ROWS));
        throw new Error('unexpected extra request');
      });
      const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 1000 });
      const result = await provider.fetchDaily('600519');
      assert.equal(calls.length, 6, label);
      assert.deepEqual(calls.map((item) => item.url), STOCK_ALL_URLS, label);
      assert.deepEqual(Object.keys(result).sort(), DAILY_KEYS, label);
      assert.equal(result.provider, 'eastmoney', label);
      assert.equal(result.adjustment, 'qfq', label);
      assert.equal(result.asOf, null, label);
      assert.deepEqual(result.candles, EM_CANDLES, label);
    }
  });

  it('新浪 qfq.js 失败/缺因子/坏因子/坏文本 → 东财，不采用未复权 raw，仍每源一次', async () => {
    const qfqFailures = [
      ['HTTP 500', () => new Response('sina qfq unavailable', { status: 500 })],
      ['网络错误', () => { throw new TypeError('fetch failed'); }],
      ['响应不是 qfq.js 文本', () => new Response('not-qfq', { status: 200 })],
      ['因子列表为空', () => sinaQfqResponse([])],
      ['因子日期全部晚于日线（窗口无可用因子）', () => sinaQfqResponse([['2030-01-01', '1.0000000000000000']])],
      ['因子值非法（0 非正）', () => sinaQfqResponse([['2025-06-26', '0'], ['2026-06-26', '1.0']])],
    ];
    for (const [label, qfqAttempt] of qfqFailures) {
      const { fetch, calls } = makeFetch((url, init, call) => {
        if (call === 1) return new Response('proxy', { status: 503 });
        if (call === 2) return new Response('web', { status: 502 });
        if (call === 3) return new Response('ifzq', { status: 500 });
        if (call === 4) return sinaRawResponse();
        if (call === 5) return qfqAttempt();
        if (call === 6) return jsonResponse(eastmoneyDailyPayload(EM_ROWS));
        throw new Error('unexpected extra request');
      });
      const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 1000 });
      const result = await provider.fetchDaily('600519');
      assert.equal(calls.length, 6, label);
      assert.deepEqual(calls.map((item) => item.url), STOCK_ALL_URLS, label);
      assert.equal(result.provider, 'eastmoney', label);
      assert.equal(result.adjustment, 'qfq', label);
      assert.equal(result.asOf, null, label);
      assert.deepEqual(result.candles, EM_CANDLES, label);
      assert.equal(result.candles[0].close, 105.5, label + '：不能退回新浪未复权 raw');
    }
  });

  it('新浪股票原始日线失败时立即取消在途 qfq.js 兄弟请求，再回退东财', async () => {
    let qfqAborted = false;
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) return new Response('proxy', { status: 503 });
      if (call === 2) return new Response('web', { status: 502 });
      if (call === 3) return new Response('ifzq', { status: 500 });
      if (call === 4) return new Response('sina raw down', { status: 503 });
      if (call === 5) {
        return new Promise((resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            qfqAborted = true;
            reject(init.signal.reason ?? new Error('aborted'));
          }, { once: true });
        });
      }
      return jsonResponse(eastmoneyDailyPayload(EM_ROWS));
    });
    const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 500 });
    const result = await provider.fetchDaily('600519');
    assert.equal(result.provider, 'eastmoney');
    assert.equal(qfqAborted, true, 'qfq.js 兄弟请求应被 abort，而不是继续占用预算');
    assert.equal(calls.length, 6);
    assert.deepEqual(calls.map((item) => item.url), STOCK_ALL_URLS);
    assert.equal(calls[4].init.signal.aborted, true);
    assert.equal(isQuantProviderError(calls[4].init.signal.reason), true);
    assert.deepEqual(result.candles, EM_CANDLES);
  });

  it('新浪股票 qfq.js 失败时立即取消在途原始日线兄弟请求，再回退东财', async () => {
    let rawAborted = false;
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) return new Response('proxy', { status: 503 });
      if (call === 2) return new Response('web', { status: 502 });
      if (call === 3) return new Response('ifzq', { status: 500 });
      if (call === 4) {
        return new Promise((resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            rawAborted = true;
            reject(init.signal.reason ?? new Error('aborted'));
          }, { once: true });
        });
      }
      if (call === 5) return new Response('sina qfq down', { status: 500 });
      return jsonResponse(eastmoneyDailyPayload(EM_ROWS));
    });
    const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 500 });
    const result = await provider.fetchDaily('600519');
    assert.equal(result.provider, 'eastmoney');
    assert.equal(rawAborted, true, '原始日线兄弟请求应被 abort，而不是等到耗尽预算');
    assert.equal(calls.length, 6);
    assert.deepEqual(calls.map((item) => item.url), STOCK_ALL_URLS);
    assert.equal(calls[3].init.signal.aborted, true);
    assert.equal(isQuantProviderError(calls[3].init.signal.reason), true);
    assert.deepEqual(result.candles, EM_CANDLES);
  });

  it('腾讯三源与新浪均失败后回退东财股票日线：fqt=1、单位手、asOf:null、provider=eastmoney', async () => {
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) return new Response('bad gateway', { status: 501 });
      if (call === 2) return new Response('server error', { status: 500 });
      if (call === 3) return new Response('bad gateway', { status: 503 });
      if (call === 4) return new Response('sina raw down', { status: 503 });
      if (call === 5) return new Response('sina qfq down', { status: 500 });
      return jsonResponse(eastmoneyDailyPayload(EM_ROWS));
    });
    const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 1000 });
    const result = await provider.fetchDaily('600519');
    assert.equal(calls.length, 6);
    assert.deepEqual(calls.map((item) => item.url), STOCK_ALL_URLS);
    const emUrl = new URL(calls[5].url);
    assert.equal(emUrl.searchParams.get('secid'), '1.600519');
    assert.equal(emUrl.searchParams.get('fqt'), '1');
    assert.equal(emUrl.searchParams.get('klt'), '101');
    assert.equal(emUrl.searchParams.get('lmt'), '320');
    assert.equal(emUrl.searchParams.get('beg'), '20250801');
    assert.equal(calls[5].init.headers.Referer.includes('eastmoney.com'), true);
    assert.deepEqual(Object.keys(result).sort(), DAILY_KEYS);
    assert.equal(result.provider, 'eastmoney');
    assert.equal(result.adjustment, 'qfq');
    assert.equal(result.asOf, null);
    assert.equal(result.stock.symbol, '600519');
    assert.deepEqual(result.candles, EM_CANDLES);
    assert.equal(Object.hasOwn(result.candles[0], 'amount'), false);
  });

  it('腾讯 proxy 成功即返回，不请求后续源，也不以其它源补齐或拼接较短数据', async () => {
    const { fetch, calls } = makeFetch(() => jsonResponse(dailyPayload([D1])));
    const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 1000 });
    const result = await provider.fetchDaily('600519');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, buildDailyUrl('sh600519'));
    assert.equal(result.provider, 'tencent');
    assert.equal(result.candles.length, 1);
    assert.deepEqual(result.candles[0], { date: '2026-12-15', open: 10, high: 10.8, low: 9.9, close: 10.5, volume: 1000 });
  });

  it('ifzq 返回较短数据时照实返回，不用其它源补齐或拼接', async () => {
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) return new Response('bad gateway', { status: 503 });
      if (call === 2) return new Response('bad gateway', { status: 502 });
      return jsonResponse(dailyPayload([IFZQ_ROWS[0]], 'sh600519'));
    });
    const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 1000 });
    const result = await provider.fetchDaily('600519');
    assert.deepEqual(calls.map((item) => item.url), STOCK_TENCENT_URLS);
    assert.equal(result.provider, 'tencent');
    assert.equal(result.candles.length, 1);
    assert.deepEqual(result.candles[0], {
      date: '2026-12-14', open: 30, high: 30.8, low: 29.9, close: 30.5, volume: 3000,
    });
  });

  it('新浪成功时只返回该源较短数据，不补齐/拼接，也不请求东财', async () => {
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) return new Response('proxy', { status: 503 });
      if (call === 2) return new Response('web', { status: 502 });
      if (call === 3) return new Response('ifzq', { status: 500 });
      if (call === 4) return sinaRawResponse([SINA_STOCK_RAW[0]]);
      if (call === 5) return sinaQfqResponse();
      throw new Error('unexpected extra request');
    });
    const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 1000 });
    const result = await provider.fetchDaily('600519');
    assert.deepEqual(calls.map((item) => item.url), STOCK_URLS_THROUGH_SINA);
    assert.equal(result.provider, 'sina');
    assert.equal(result.candles.length, 1);
    assert.deepEqual(result.candles[0], SINA_STOCK_CANDLES[0]);
    assert.equal(result.candles[0].close, 1374.51);
  });

  it('fetchBenchmark：腾讯 proxy 失败后回退腾讯 web，代码/名称固定且 asOf 来自真实时间戳', async () => {
    const rows = [
      ['2026-12-16', '3608.43', '3622.14', '3638.81', '3606.47', '413067795'],
      ['2026-12-17', '3622.14', '3630.00', '3640.00', '3610.00', '123456789'],
    ];
    const quote = qt({ 30: '20261217100500' });
    const { fetch, calls } = makeFetch((url, init, call) =>
      call === 1
        ? new Response('bad gateway', { status: 503 })
        : jsonResponse(dailyPayload(rows, 'sh000001', { dayOnly: true, quote })),
    );
    const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 1000 });
    const result = await provider.fetchBenchmark();
    assert.deepEqual(calls.map((item) => item.url), [buildDailyUrl('sh000001'), buildDailyWebUrl('sh000001')]);
    assert.deepEqual(Object.keys(result).sort(), BENCHMARK_KEYS);
    assert.equal(result.symbol, '000001');
    assert.equal(result.name, '上证指数');
    assert.equal(result.provider, 'tencent');
    assert.equal(result.adjustment, 'none');
    assert.equal(result.asOf, '2026-12-17T10:05:00+08:00');
    assert.equal(result.candles.length, 2);
    assert.deepEqual(result.candles[1], {
      date: '2026-12-17',
      open: 3622.14,
      high: 3640,
      low: 3610,
      close: 3630,
      volume: 123456789,
    });
  });

  it('fetchBenchmark：腾讯 proxy 与 web 均失败后回退 ifzq，指数 day 键成功且 asOf 来自真实时间戳', async () => {
    const rows = [
      ['2026-12-16', '3608.43', '3622.14', '3638.81', '3606.47', '413067795'],
      ['2026-12-17', '3622.14', '3630.00', '3640.00', '3610.00', '123456789'],
    ];
    const quote = qt({ 1: '上证指数', 30: '20261217104515' });
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) return new Response('bad gateway', { status: 503 });
      if (call === 2) return new Response('bad gateway', { status: 502 });
      return jsonResponse(dailyPayload(rows, 'sh000001', { dayOnly: true, quote }));
    });
    const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 1000 });
    const result = await provider.fetchBenchmark();
    assert.deepEqual(calls.map((item) => item.url), BENCHMARK_TENCENT_URLS);
    assert.deepEqual(Object.keys(result).sort(), BENCHMARK_KEYS);
    assert.equal(result.symbol, '000001');
    assert.equal(result.name, '上证指数');
    assert.equal(result.provider, 'tencent');
    assert.equal(result.adjustment, 'none');
    assert.equal(result.asOf, '2026-12-17T10:45:15+08:00');
    assert.deepEqual(result.candles, [
      { date: '2026-12-16', open: 3608.43, high: 3638.81, low: 3606.47, close: 3622.14, volume: 413067795 },
      { date: '2026-12-17', open: 3622.14, high: 3640, low: 3610, close: 3630, volume: 123456789 },
    ]);
  });

  it('fetchBenchmark：腾讯三源均失败后回退新浪指数，只请求原始日线一次，OHLC 不复权、volume/100', async () => {
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) return new Response('proxy', { status: 503 });
      if (call === 2) return new Response('web', { status: 502 });
      if (call === 3) return new Response('ifzq', { status: 500 });
      if (call === 4) return jsonResponse(SINA_INDEX_RAW);
      throw new Error('unexpected extra request');
    });
    const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 1000 });
    const result = await provider.fetchBenchmark();
    assert.deepEqual(calls.map((item) => item.url), BENCHMARK_URLS_THROUGH_SINA);
    assert.equal(calls[3].url, SINA_INDEX_URL);
    assert.equal(calls.some((item) => item.url === buildSinaQfqUrl('sh000001')), false, '指数不得请求 qfq.js');
    assert.equal(calls[3].init.headers.Referer, 'https://finance.sina.com.cn/');
    assert.deepEqual(Object.keys(result).sort(), BENCHMARK_KEYS);
    assert.equal(result.symbol, '000001');
    assert.equal(result.name, '上证指数');
    assert.equal(result.provider, 'sina');
    assert.equal(result.adjustment, 'none');
    assert.equal(result.asOf, null);
    assert.deepEqual(result.candles, SINA_INDEX_CANDLES);
    assert.equal(result.candles[0].open, 3770.676, '指数原始三位小数 OHLC 原样保留，不除以因子、不 round2');
    assert.equal(result.candles[0].volume, 691552959, '指数 volume(股)/100=手');
    assert.equal(Object.hasOwn(result, 'stock'), false);
    assert.equal(Object.hasOwn(result, 'fetchedAt'), false);
  });

  it('fetchBenchmark：新浪指数 HTTP/网络/坏 JSON/空或非法数据均回退东财 secid=1.000001、fqt=1', async () => {
    const emRows = [
      '2026-12-17,3622.14,3630.00,3640.00,3610.00,98765432,0,0,0,0,0',
      '2026-12-16,3608.43,3622.14,3638.81,3606.47,413067795,0,0,0,0,0',
    ];
    const scenarios = [
      ['HTTP 500', () => new Response('sina index down', { status: 500 })],
      ['网络错误', () => { throw new TypeError('fetch failed'); }],
      ['坏 JSON', () => new Response('{oops', { status: 200 })],
      ['非数组结构', () => jsonResponse({ data: [] })],
      ['空数组', () => jsonResponse([])],
      ['全部行非法', () => jsonResponse([sinaRaw('2025-08-21', 'bad', '3787.981', '3757.992', '3771.099', '1')])],
    ];
    for (const [label, fourthAttempt] of scenarios) {
      const { fetch, calls } = makeFetch((url, init, call) => {
        if (call === 1) return new Response('bad gateway', { status: 503 });
        if (call === 2) return new Response('bad gateway', { status: 502 });
        if (call === 3) return new Response('server error', { status: 500 });
        if (call === 4) return fourthAttempt();
        if (call === 5) return jsonResponse(eastmoneyDailyPayload(emRows, { code: '000001', market: 1, name: '上证指数' }));
        throw new Error('unexpected extra request');
      });
      const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 1000 });
      const result = await provider.fetchBenchmark();
      assert.equal(calls.length, 5, label);
      assert.deepEqual(calls.map((item) => item.url), BENCHMARK_ALL_URLS, label);
      assert.equal(calls[3].url, SINA_INDEX_URL, label);
      assert.equal(calls.some((item) => item.url.includes('qfq.js')), false, label);
      const emUrl = new URL(calls[4].url);
      assert.equal(emUrl.searchParams.get('secid'), '1.000001', label);
      assert.equal(emUrl.searchParams.get('fqt'), '1', label);
      assert.deepEqual(Object.keys(result).sort(), BENCHMARK_KEYS, label);
      assert.equal(result.symbol, '000001', label);
      assert.equal(result.name, '上证指数', label);
      assert.equal(result.provider, 'eastmoney', label);
      assert.equal(result.adjustment, 'none', label);
      assert.equal(result.asOf, null, label);
      assert.deepEqual(result.candles, [
        { date: '2026-12-16', open: 3608.43, high: 3638.81, low: 3606.47, close: 3622.14, volume: 413067795 },
        { date: '2026-12-17', open: 3622.14, high: 3640, low: 3610, close: 3630, volume: 98765432 },
      ], label);
    }
  });

  it('fetchBenchmark：新浪指数仅返回 1 根时照实返回，不用其它源补齐或拼接', async () => {
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) return new Response('proxy', { status: 503 });
      if (call === 2) return new Response('web', { status: 502 });
      if (call === 3) return new Response('ifzq', { status: 500 });
      return jsonResponse([SINA_INDEX_RAW[0]]);
    });
    const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 1000 });
    const result = await provider.fetchBenchmark();
    assert.deepEqual(calls.map((item) => item.url), BENCHMARK_URLS_THROUGH_SINA);
    assert.equal(result.provider, 'sina');
    assert.equal(result.adjustment, 'none');
    assert.equal(result.candles.length, 1);
    assert.deepEqual(result.candles[0], SINA_INDEX_CANDLES[0]);
  });

  it('五源全败（股票五源六请求）：每源仅尝试一次、retries 不放大，最终抛最后源东财错误', async () => {
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) return new Response('first', { status: 503 });
      if (call === 2) return new Response('second', { status: 404 });
      if (call === 3) return new Response('third', { status: 502 });
      if (call === 4) return new Response('sina raw', { status: 503 });
      if (call === 5) return new Response('sina qfq', { status: 403 });
      return new Response('eastmoney', { status: 500 });
    });
    const provider = createQuantProvider({ fetch, retries: 3, timeoutMs: 1000 });
    await assert.rejects(provider.fetchDaily('600519'), (error) =>
      assertProviderError(error, 'PROVIDER_HTTP_ERROR', { retryable: true, status: 500 }),
    );
    assert.equal(calls.length, 6);
    assert.deepEqual(calls.map((item) => item.url), STOCK_ALL_URLS);
  });

  it('fetchBenchmark 五源全败：新浪只请求原始日线一次、retries 不放大，最终抛东财 429 错误', async () => {
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) return new Response('first', { status: 503 });
      if (call === 2) return new Response('second', { status: 404 });
      if (call === 3) return new Response('third', { status: 502 });
      if (call === 4) return new Response('sina index', { status: 503 });
      return new Response('eastmoney rate limited', { status: 429 });
    });
    const provider = createQuantProvider({ fetch, retries: 3, timeoutMs: 1000 });
    await assert.rejects(provider.fetchBenchmark(), (error) =>
      assertProviderError(error, 'PROVIDER_HTTP_ERROR', { retryable: true, status: 429 }),
    );
    assert.equal(calls.length, 5);
    assert.deepEqual(calls.map((item) => item.url), BENCHMARK_ALL_URLS);
  });

  it('东财最终备用源空数据/坏 JSON/业务码异常时抛最后源错误，不重试整条链（股票六请求）', async () => {
    const cases = [
      ['klines 为空', () => jsonResponse(eastmoneyDailyPayload([])), 'PROVIDER_EMPTY_DATA'],
      ['坏 JSON', () => new Response('{oops', { status: 200 }), 'PROVIDER_BAD_RESPONSE'],
      ['rc 非 0', () => jsonResponse({ rc: 102, data: null }), 'PROVIDER_BAD_RESPONSE'],
    ];
    for (const [label, fourthAttempt, code] of cases) {
      const { fetch, calls } = makeFetch((url, init, call) => {
        if (call === 1) return new Response('first', { status: 503 });
        if (call === 2) return new Response('second', { status: 500 });
        if (call === 3) return new Response('third', { status: 502 });
        if (call === 4) return new Response('sina raw', { status: 503 });
        if (call === 5) return new Response('sina qfq', { status: 500 });
        return fourthAttempt();
      });
      const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 1000 });
      await assert.rejects(
        provider.fetchDaily('600519'),
        (error) => {
          assertProviderError(error, code, { retryable: false });
          return true;
        },
        label,
      );
      assert.equal(calls.length, 6, label);
      assert.deepEqual(calls.map((item) => item.url), STOCK_ALL_URLS, label);
    }
  });

  it('股票五源全部挂起时受 timeoutMs 总预算约束，不按每源超时×重试累加（六次请求）', async () => {
    const { fetch, calls } = makeFetch(() => new Promise(() => {}));
    const provider = createQuantProvider({ fetch, timeoutMs: 240, retries: 2 });
    const started = Date.now();
    await assert.rejects(provider.fetchDaily('600519'), (error) =>
      assertProviderError(error, 'PROVIDER_TIMEOUT', { retryable: true }),
    );
    const elapsed = Date.now() - started;
    assert.equal(calls.length, 6, '实际请求: ' + calls.map((item) => item.url).join(' | '));
    assert.deepEqual(calls.map((item) => item.url), STOCK_ALL_URLS);
    assert.equal(calls[3].init.signal.aborted, true);
    assert.equal(calls[4].init.signal.aborted, true);
    assert.ok(elapsed >= 160, 'elapsed ' + elapsed + 'ms should use the chain budget');
    assert.ok(elapsed < 1200, 'elapsed ' + elapsed + 'ms should stay within total timeout budget');
  });

  it('fetchBenchmark 五源全部挂起时同样受 timeoutMs 总预算约束（五次请求）', async () => {
    const { fetch, calls } = makeFetch(() => new Promise(() => {}));
    const provider = createQuantProvider({ fetch, timeoutMs: 240, retries: 2 });
    const started = Date.now();
    await assert.rejects(provider.fetchBenchmark(), (error) =>
      assertProviderError(error, 'PROVIDER_TIMEOUT', { retryable: true }),
    );
    const elapsed = Date.now() - started;
    assert.equal(calls.length, 5, '实际请求: ' + calls.map((item) => item.url).join(' | '));
    assert.deepEqual(calls.map((item) => item.url), BENCHMARK_ALL_URLS);
    assert.ok(elapsed >= 160, 'elapsed ' + elapsed + 'ms should use the chain budget');
    assert.ok(elapsed < 1200, 'elapsed ' + elapsed + 'ms should stay within total timeout budget');
  });

  it('腾讯 proxy 超时后仍回退腾讯 web 成功，且不重试挂起的 proxy', async () => {
    const { fetch, calls } = makeFetch((url, init, call) =>
      call === 1 ? new Promise(() => {}) : jsonResponse(dailyPayload(WEB_ROWS)),
    );
    const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 120 });
    const started = Date.now();
    const result = await provider.fetchDaily('600519');
    const elapsed = Date.now() - started;
    assert.equal(calls.length, 2);
    assert.deepEqual(calls.map((item) => item.url), [buildDailyUrl('sh600519'), buildDailyWebUrl('sh600519')]);
    assert.equal(result.provider, 'tencent');
    assert.equal(result.candles.length, 2);
    assert.equal(result.candles[0].close, 20.5);
    assert.ok(elapsed >= 10, 'elapsed ' + elapsed + 'ms should wait for the proxy timeout slice');
    assert.ok(elapsed < 1000, 'elapsed ' + elapsed + 'ms should return promptly via web');
  });

  it('外部 Abort 在第二源时立即终止回退链：不再请求 ifzq/新浪/东财、不重试，cause 保留取消原因', async () => {
    const controller = new AbortController();
    const reason = new Error('user cancel');
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) return new Response('bad gateway', { status: 503 });
      return new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason ?? new Error('aborted')), { once: true });
      });
    });
    const provider = createQuantProvider({ fetch, timeoutMs: 1000, retries: 2 });
    const pending = provider.fetchDaily('600519', { signal: controller.signal });
    setTimeout(() => controller.abort(reason), 15);
    await assert.rejects(pending, (error) => {
      assertProviderError(error, 'PROVIDER_ABORTED');
      assert.equal(error.cause, reason);
      return true;
    });
    assert.equal(calls.length, 2);
    assert.deepEqual(calls.map((item) => item.url), [buildDailyUrl('sh600519'), buildDailyWebUrl('sh600519')]);
    assert.equal(calls[1].init.signal.aborted, true);
    assert.equal(calls[1].init.signal.reason, reason);
  });

  it('外部 Abort 在第三源 ifzq 时立即终止回退链：不请求新浪/东财、不重试，cause 保留取消原因', async () => {
    const controller = new AbortController();
    const reason = new Error('user cancel');
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) return new Response('bad gateway', { status: 503 });
      if (call === 2) return new Response('bad gateway', { status: 502 });
      return new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason ?? new Error('aborted')), { once: true });
      });
    });
    const provider = createQuantProvider({ fetch, timeoutMs: 1000, retries: 2 });
    const pending = provider.fetchDaily('600519', { signal: controller.signal });
    setTimeout(() => controller.abort(reason), 15);
    await assert.rejects(pending, (error) => {
      assertProviderError(error, 'PROVIDER_ABORTED');
      assert.equal(error.cause, reason);
      return true;
    });
    assert.equal(calls.length, 3);
    assert.deepEqual(calls.map((item) => item.url), STOCK_TENCENT_URLS);
    assert.equal(calls[2].init.signal.aborted, true);
    assert.equal(calls[2].init.signal.reason, reason);
  });

  it('外部 Abort 在第四源新浪股票两请求期间立即终止：两个请求 signal 均中止，不请求东财、不重试', async () => {
    const controller = new AbortController();
    const reason = new Error('user cancel sina');
    const abortedCalls = [];
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) return new Response('bad gateway', { status: 503 });
      if (call === 2) return new Response('bad gateway', { status: 502 });
      if (call === 3) return new Response('server error', { status: 500 });
      if (call === 4 || call === 5) {
        return new Promise((resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            abortedCalls.push(call);
            reject(init.signal.reason ?? new Error('aborted'));
          }, { once: true });
        });
      }
      throw new Error('unexpected extra request');
    });
    const provider = createQuantProvider({ fetch, timeoutMs: 1000, retries: 2 });
    const pending = provider.fetchDaily('600519', { signal: controller.signal });
    setTimeout(() => controller.abort(reason), 15);
    await assert.rejects(pending, (error) => {
      assertProviderError(error, 'PROVIDER_ABORTED');
      assert.equal(error.cause, reason);
      return true;
    });
    assert.equal(calls.length, 5, '实际请求: ' + calls.map((item) => item.url).join(' | '));
    assert.deepEqual(calls.map((item) => item.url), STOCK_URLS_THROUGH_SINA);
    assert.deepEqual(abortedCalls.sort(), [4, 5], '新浪 raw 与 qfq.js 两请求都应被取消');
    for (const index of [3, 4]) {
      assert.equal(calls[index].init.signal.aborted, true, '新浪请求 ' + (index + 1));
      assert.equal(calls[index].init.signal.reason, reason, '新浪请求 ' + (index + 1));
    }
  });

  it('外部 Abort 在第五源东财时立即终止回退链：不重试、cause 保留取消原因', async () => {
    const controller = new AbortController();
    const reason = new Error('user cancel eastmoney');
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) return new Response('proxy', { status: 503 });
      if (call === 2) return new Response('web', { status: 502 });
      if (call === 3) return new Response('ifzq', { status: 500 });
      if (call === 4) return new Response('sina raw', { status: 503 });
      if (call === 5) return new Response('sina qfq', { status: 500 });
      return new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason ?? new Error('aborted')), { once: true });
      });
    });
    const provider = createQuantProvider({ fetch, timeoutMs: 1000, retries: 2 });
    const pending = provider.fetchDaily('600519', { signal: controller.signal });
    setTimeout(() => controller.abort(reason), 15);
    await assert.rejects(pending, (error) => {
      assertProviderError(error, 'PROVIDER_ABORTED');
      assert.equal(error.cause, reason);
      return true;
    });
    assert.equal(calls.length, 6);
    assert.deepEqual(calls.map((item) => item.url), STOCK_ALL_URLS);
    assert.equal(calls[5].init.signal.aborted, true);
    assert.equal(calls[5].init.signal.reason, reason);
  });
});
