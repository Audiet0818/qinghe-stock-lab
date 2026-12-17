/**
 * 量化数据 Provider 离线单测（shared task-17；task-25/task-27 起覆盖日线顺序回退）。
 *
 * 全部通过注入 fetch 驱动，不访问网络。fixture 形状来自 2026-12-17 对腾讯与东财公开接口的实测：
 *   - 日线/指数：腾讯 proxy/web/ifzq 的 fqkline（股票 qfqday，指数只有 day 键），行 [date, open, close, high, low, volume(手)]。
 *   - 日线备用：东财 push2his kline，行 date,open,close,high,low,volume(手),...；fqt=1 前复权。
 *   - 分时：腾讯 minute/query，行 "HHmm price cumulativeVolume(手) cumulativeAmount(元)"。
 *   - 资金流：东财 fflow daykline，行 date + 5 个金额（元），缺失为 "-"。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import providerDefault, {
  DAILY_BARS,
  QUANT_STOCKS,
  QuantProviderError,
  buildDailyUrl,
  buildDailyWebUrl,
  buildDailyIfzqUrl,
  buildEastmoneyDailyUrl,
  buildFundFlowUrl,
  buildIntradayUrl,
  createQuantProvider,
  eastmoneySecid,
  findQuantStock,
  isQuantProviderError,
  parseDailyPayload,
  parseEastmoneyDailyPayload,
  parseFundFlowPayload,
  parseIntradayPayload,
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

  it('URL builder 与实测上游 URL 完全一致（含腾讯 web/ifzq 与东财 fqt=1 备用源）', () => {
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

  it('fetchBenchmark 固定 sh000001，day 回退，name 固定上证指数', async () => {
    const payload = dailyPayload([D1, D2, D3], 'sh000001', {
      dayOnly: true,
      quote: qt({ 1: '上证指数', 30: '20261217091100' }),
    });
    const { fetch, calls } = makeFetch(() => jsonResponse(payload));
    const provider = createQuantProvider({ fetch, timeoutMs: 1000, retries: 0 });
    const result = await provider.fetchBenchmark();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, buildDailyUrl('sh000001'));
    assert.deepEqual(Object.keys(result).sort(), ['asOf', 'candles', 'name', 'provider', 'symbol']);
    assert.equal(result.symbol, '000001');
    assert.equal(result.name, '上证指数');
    assert.equal(result.provider, 'tencent');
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
// 日线/指数顺序回退：腾讯 proxy → 腾讯 web → 腾讯 ifzq → 东财（fqt=1）
// ---------------------------------------------------------------------------

describe('createQuantProvider · 日线/指数顺序回退（腾讯 proxy → 腾讯 web → 腾讯 ifzq → 东财）', () => {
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
  const DAILY_KEYS = ['adjustment', 'asOf', 'candles', 'provider', 'stock'];
  const BENCHMARK_KEYS = ['asOf', 'candles', 'name', 'provider', 'symbol'];
  const FOUR_URLS = [
    buildDailyUrl('sh600519'),
    buildDailyWebUrl('sh600519'),
    buildDailyIfzqUrl('sh600519'),
    buildEastmoneyDailyUrl('1.600519'),
  ];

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

  it('腾讯 proxy 与 web 均失败后回退 ifzq 独立主机：股票取非空 qfqday，不请求东财', async () => {
    const payload = dailyPayload(IFZQ_ROWS, 'sh600519', { quote: qt({ 30: '20261217104513' }) });
    payload.data.sh600519.day = [['2026-12-16', '99.00', '99.50', '99.80', '98.00', '100']];
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) return new Response('bad gateway', { status: 501 });
      if (call === 2) return new Response('server error', { status: 500 });
      return jsonResponse(payload);
    });
    const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 1000 });
    const result = await provider.fetchDaily('600519');
    assert.deepEqual(calls.map((item) => item.url), [
      buildDailyUrl('sh600519'),
      buildDailyWebUrl('sh600519'),
      buildDailyIfzqUrl('sh600519'),
    ]);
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

  it('ifzq 网络错误/坏 JSON/业务码/缺或空 qfqday/全部非法行均立即回退东财，四源各一次', async () => {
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
        return jsonResponse(eastmoneyDailyPayload(EM_ROWS));
      });
      const provider = createQuantProvider({ fetch, retries: 3, timeoutMs: 1000 });
      const result = await provider.fetchDaily('600519');
      assert.deepEqual(calls.map((item) => item.url), FOUR_URLS, label);
      assert.equal(result.provider, 'eastmoney', label);
      assert.equal(result.adjustment, 'qfq', label);
      assert.equal(result.asOf, null, label);
      assert.deepEqual(result.candles, [
        { date: '2026-12-16', open: 100, high: 110, low: 99, close: 105.5, volume: 13000 },
        { date: '2026-12-17', open: 105.5, high: 108, low: 104, close: 106, volume: 2222 },
      ], label);
    }
  });

  it('腾讯 proxy、web 与 ifzq 均失败后回退东财股票日线：fqt=1、单位手、asOf:null、provider=eastmoney', async () => {
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) return new Response('bad gateway', { status: 501 });
      if (call === 2) return new Response('server error', { status: 500 });
      if (call === 3) return new Response('bad gateway', { status: 503 });
      return jsonResponse(eastmoneyDailyPayload(EM_ROWS));
    });
    const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 1000 });
    const result = await provider.fetchDaily('600519');
    assert.deepEqual(calls.map((item) => item.url), FOUR_URLS);
    const emUrl = new URL(calls[3].url);
    assert.equal(emUrl.searchParams.get('secid'), '1.600519');
    assert.equal(emUrl.searchParams.get('fqt'), '1');
    assert.equal(emUrl.searchParams.get('klt'), '101');
    assert.equal(emUrl.searchParams.get('lmt'), '320');
    assert.equal(emUrl.searchParams.get('beg'), '20250801');
    assert.match(calls[3].init.headers.Referer, /eastmoney\.com/);
    assert.deepEqual(Object.keys(result).sort(), DAILY_KEYS);
    assert.equal(result.provider, 'eastmoney');
    assert.equal(result.adjustment, 'qfq');
    assert.equal(result.asOf, null);
    assert.equal(result.stock.symbol, '600519');
    assert.deepEqual(result.candles, [
      { date: '2026-12-16', open: 100, high: 110, low: 99, close: 105.5, volume: 13000 },
      { date: '2026-12-17', open: 105.5, high: 108, low: 104, close: 106, volume: 2222 },
    ]);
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
    assert.deepEqual(calls.map((item) => item.url), FOUR_URLS.slice(0, 3));
    assert.equal(result.provider, 'tencent');
    assert.equal(result.candles.length, 1);
    assert.deepEqual(result.candles[0], {
      date: '2026-12-14', open: 30, high: 30.8, low: 29.9, close: 30.5, volume: 3000,
    });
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
    assert.deepEqual(calls.map((item) => item.url), [
      buildDailyUrl('sh000001'),
      buildDailyWebUrl('sh000001'),
      buildDailyIfzqUrl('sh000001'),
    ]);
    assert.deepEqual(Object.keys(result).sort(), BENCHMARK_KEYS);
    assert.equal(result.symbol, '000001');
    assert.equal(result.name, '上证指数');
    assert.equal(result.provider, 'tencent');
    assert.equal(result.asOf, '2026-12-17T10:45:15+08:00');
    assert.deepEqual(result.candles, [
      { date: '2026-12-16', open: 3608.43, high: 3638.81, low: 3606.47, close: 3622.14, volume: 413067795 },
      { date: '2026-12-17', open: 3622.14, high: 3640, low: 3610, close: 3630, volume: 123456789 },
    ]);
  });

  it('fetchBenchmark：腾讯三源均失败后回退东财指数 secid=1.000001，返回 provider=eastmoney/asOf:null', async () => {
    const emRows = [
      '2026-12-17,3622.14,3630.00,3640.00,3610.00,98765432,0,0,0,0,0',
      '2026-12-16,3608.43,3622.14,3638.81,3606.47,413067795,0,0,0,0,0',
    ];
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) return new Response('bad gateway', { status: 502 });
      if (call === 2) throw new TypeError('fetch failed');
      if (call === 3) return new Response('{broken', { status: 200 });
      return jsonResponse(eastmoneyDailyPayload(emRows, { code: '000001', market: 1, name: '上证指数' }));
    });
    const provider = createQuantProvider({ fetch, retries: 2, timeoutMs: 1000 });
    const result = await provider.fetchBenchmark();
    assert.deepEqual(calls.map((item) => item.url), [
      buildDailyUrl('sh000001'),
      buildDailyWebUrl('sh000001'),
      buildDailyIfzqUrl('sh000001'),
      buildEastmoneyDailyUrl('1.000001'),
    ]);
    assert.equal(calls[3].url, buildEastmoneyDailyUrl('1.000001'));
    assert.equal(new URL(calls[3].url).searchParams.get('secid'), '1.000001');
    assert.equal(new URL(calls[3].url).searchParams.get('fqt'), '1');
    assert.deepEqual(Object.keys(result).sort(), BENCHMARK_KEYS);
    assert.equal(result.symbol, '000001');
    assert.equal(result.name, '上证指数');
    assert.equal(result.provider, 'eastmoney');
    assert.equal(result.asOf, null);
    assert.equal(result.candles.length, 2);
    assert.deepEqual(result.candles[0], {
      date: '2026-12-16',
      open: 3608.43,
      high: 3638.81,
      low: 3606.47,
      close: 3622.14,
      volume: 413067795,
    });
  });

  it('四源全败：每源仅尝试一次（retries 不放大日线请求），最终抛最后源错误', async () => {
    const { fetch, calls } = makeFetch((url, init, call) => {
      if (call === 1) return new Response('first', { status: 503 });
      if (call === 2) return new Response('second', { status: 404 });
      if (call === 3) return new Response('third', { status: 502 });
      return new Response('fourth', { status: 500 });
    });
    const provider = createQuantProvider({ fetch, retries: 3, timeoutMs: 1000 });
    await assert.rejects(provider.fetchDaily('600519'), (error) =>
      assertProviderError(error, 'PROVIDER_HTTP_ERROR', { retryable: true, status: 500 }),
    );
    assert.equal(calls.length, 4);
    assert.deepEqual(calls.map((item) => item.url), FOUR_URLS);
  });

  it('东财最终备用源空数据/坏 JSON/业务码异常时抛最后源错误，不重试整条链', async () => {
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
      assert.equal(calls.length, 4, label);
      assert.deepEqual(calls.map((item) => item.url), FOUR_URLS, label);
    }
  });

  it('四源全部挂起时受 timeoutMs 总预算约束，不按每源超时×重试累加', async () => {
    const { fetch, calls } = makeFetch(() => new Promise(() => {}));
    const provider = createQuantProvider({ fetch, timeoutMs: 90, retries: 2 });
    const started = Date.now();
    await assert.rejects(provider.fetchDaily('600519'), (error) =>
      assertProviderError(error, 'PROVIDER_TIMEOUT', { retryable: true }),
    );
    const elapsed = Date.now() - started;
    assert.equal(calls.length, 4);
    assert.deepEqual(calls.map((item) => item.url), FOUR_URLS);
    assert.ok(elapsed >= 60, 'elapsed ' + elapsed + 'ms should use the chain budget');
    assert.ok(elapsed < 500, 'elapsed ' + elapsed + 'ms should stay within total timeout budget');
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
    assert.ok(elapsed >= 25, 'elapsed ' + elapsed + 'ms should wait for the proxy timeout slice');
    assert.ok(elapsed < 1000, 'elapsed ' + elapsed + 'ms should return promptly via web');
  });

  it('外部 Abort 在第二源时立即终止回退链：不再请求 ifzq/东财、不重试，cause 保留取消原因', async () => {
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

  it('外部 Abort 在第三源 ifzq 时立即终止回退链：不请求东财、不重试，cause 保留取消原因', async () => {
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
    assert.deepEqual(calls.map((item) => item.url), FOUR_URLS.slice(0, 3));
    assert.equal(calls[2].init.signal.aborted, true);
    assert.equal(calls[2].init.signal.reason, reason);
  });
});
