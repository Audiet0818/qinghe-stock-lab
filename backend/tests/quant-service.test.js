/**
 * 量化服务单测：全部离线，注入假 provider 与可调时钟。
 * 覆盖：窗口切片+warmup 信号、对比/资金流算法、单飞/超时/取消、TTL/负缓存/隔离、错误映射。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { QUANT_STOCKS } from '../quant/provider.js';
import { calculateIndicators, detectSignals, sliceIndicators } from '../quant/indicators.js';
import {
  QUANT_RANGE_BARS,
  QUANT_SYMBOLS,
  QuantError,
  createDefaultQuantService,
  createQuantService,
  isQuantError,
} from '../quant/service.js';

const CLOCK0 = Date.parse('2026-12-17T02:30:00.000Z');
const DAY_MS = 86400000;

function dayAt(i) {
  return new Date(Date.UTC(2025, 0, 1) + i * DAY_MS).toISOString().slice(0, 10);
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function stockFor(symbol) {
  const found = QUANT_STOCKS.find((item) => item.symbol === symbol);
  assert.ok(found, `fixture stock ${symbol} must exist`);
  return { ...found };
}

function makeLinearDaily(n = 320, { start = 100, step = 0.1, volume = 1000 } = {}) {
  return Array.from({ length: n }, (_, i) => {
    const close = round2(start + i * step);
    return {
      date: dayAt(i),
      open: round2(close - 0.01),
      high: round2(close + 0.2),
      low: round2(close - 0.2),
      close,
      volume: volume + (i % 5),
    };
  });
}

function candlesFromCloses(closes, dates = null) {
  return closes.map((close, i) => ({
    date: dates ? dates[i] : dayAt(i),
    open: close,
    high: round2(close * 1.01),
    low: round2(close * 0.99),
    close,
    volume: 1000,
  }));
}

function benchmarkRows(entries) {
  return entries.map(([date, close]) => ({ date, open: close, high: close, low: close, close, volume: 100000 }));
}

function buildPayloads() {
  const stock = stockFor('600519');
  const candles = makeLinearDaily(320);
  const dates = candles.map((candle) => candle.date);
  return {
    daily: {
      stock,
      candles,
      asOf: '2020-01-02T15:00:00+08:00',
      provider: 'tencent',
      adjustment: 'qfq',
    },
    benchmark: {
      symbol: '000001',
      name: '上证指数',
      candles: dates.map((date, i) => ({
        date,
        open: 3000 + i,
        high: 3010 + i,
        low: 2990 + i,
        close: 3000 + i * 1.5,
        volume: 100000 + i,
      })),
      asOf: '2020-01-02T15:00:00+08:00',
      provider: 'tencent',
    },
    fundFlow: {
      points: dates.map((date, i) => ({
        date,
        mainNet: 1_000_000 + i * 1000,
        smallNet: -10_000 - i * 10,
        mediumNet: 5000,
        largeNet: -500,
        superLargeNet: 2000 + i,
      })),
      asOf: null,
      provider: 'eastmoney',
    },
    intraday: {
      stock,
      date: '2026-12-17',
      previousClose: 131.9,
      points: [
        { time: '09:30', price: 132.0, cumulativeVolume: 100, cumulativeAmount: 1_320_000, volume: 100, amount: 1_320_000, averagePrice: 132.0 },
        { time: '09:31', price: 132.2, cumulativeVolume: 150, cumulativeAmount: 1_981_000, volume: 50, amount: 661_000, averagePrice: 132.066667 },
        { time: '09:32', price: 131.8, cumulativeVolume: 230, cumulativeAmount: 3_036_200, volume: 80, amount: 1_054_400, averagePrice: 132.008696 },
        { time: '09:33', price: 132.1, cumulativeVolume: 300, cumulativeAmount: 3_962_500, volume: 70, amount: 926_300, averagePrice: 132.083333 },
      ],
      asOf: '2026-12-17T09:33:00+08:00',
      provider: 'tencent',
    },
  };
}

function makeFakeProvider(payloads = buildPayloads()) {
  const state = {
    calls: { daily: [], benchmark: 0, fundFlow: [], intraday: [] },
    handlers: {},
  };
  const provider = {
    fetchDaily(symbol, options) {
      state.calls.daily.push(symbol);
      if (state.handlers.fetchDaily) return state.handlers.fetchDaily(symbol, options);
      return Promise.resolve(structuredClone(payloads.daily));
    },
    fetchBenchmark(options) {
      state.calls.benchmark += 1;
      if (state.handlers.fetchBenchmark) return state.handlers.fetchBenchmark(options);
      return Promise.resolve(structuredClone(payloads.benchmark));
    },
    fetchFundFlow(symbol, options) {
      state.calls.fundFlow.push(symbol);
      if (state.handlers.fetchFundFlow) return state.handlers.fetchFundFlow(symbol, options);
      return Promise.resolve(structuredClone(payloads.fundFlow));
    },
    fetchIntraday(symbol, options) {
      state.calls.intraday.push(symbol);
      if (state.handlers.fetchIntraday) return state.handlers.fetchIntraday(symbol, options);
      return Promise.resolve(structuredClone(payloads.intraday));
    },
  };
  return { provider, state, payloads };
}

function makeSetup(options = {}) {
  const payloads = options.payloads ?? buildPayloads();
  const { provider, state } = makeFakeProvider(payloads);
  const clock = { now: options.now ?? CLOCK0 };
  const service = createQuantService({ provider, now: () => clock.now, ...(options.serviceOptions ?? {}) });
  return { provider, state, payloads, clock, service };
}

function flush() {
  return new Promise((resolve) => setImmediate(resolve));
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function providerError(code, message = code) {
  const error = new Error(message);
  error.name = 'QuantProviderError';
  error.code = code;
  error.retryable = code === 'PROVIDER_TIMEOUT' || code === 'PROVIDER_NETWORK_ERROR';
  return error;
}

function approx(actual, expected, epsilon = 1e-6) {
  assert.equal(typeof actual, 'number');
  assert.ok(Number.isFinite(actual), `expected finite number, got ${actual}`);
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} should be within ${epsilon} of ${expected}`);
}

async function expectQuantError(promise, status, code) {
  let caught = null;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  assert.ok(caught, 'expected promise to reject');
  assert.ok(caught instanceof QuantError, `expected QuantError, got ${caught?.name}: ${caught?.message}`);
  assert.equal(isQuantError(caught), true);
  assert.equal(caught.name, 'QuantError');
  assert.equal(caught.status, status);
  if (code !== undefined) assert.equal(caught.code, code);
  return caught;
}

// ---------------------------------------------------------------------------
// 1. 响应形状 + range 切片 + 完整历史 warmup
// ---------------------------------------------------------------------------

test('service: 响应完整形状、默认 3M、1W 首日信号引用窗口外历史、各周期切片一致', async () => {
  const payloads = buildPayloads();
  // 最后一根为 index 319；index 315 是 1W（315..319）的起始日：
  // 前 5 日均量(310..314)=100、当日量 180 → 量比1.8；前收100涨到110 → +10% 涨停。
  payloads.daily.candles = Array.from({ length: 320 }, (_, i) => {
    const close = i < 315 ? 100 : i === 315 ? 110 : round2(110 + (i - 315) * 0.01);
    return { date: dayAt(i), open: close, high: round2(close * 1.01), low: round2(close * 0.99), close, volume: i === 315 ? 180 : 100 };
  });
  const { service, state, clock } = makeSetup({ payloads });
  assert.equal(QUANT_RANGE_BARS['1W'], 5);
  assert.equal(QUANT_RANGE_BARS['1M'], 22);
  assert.equal(QUANT_RANGE_BARS['3M'], 66);
  assert.equal(QUANT_RANGE_BARS['1Y'], 252);
  assert.deepEqual([...QUANT_SYMBOLS].sort(), ['000001', '000858', '002594', '300750', '600036', '600519', '600900', '601318']);
  assert.equal(QUANT_SYMBOLS.length, 8);
  assert.equal(typeof service.close, 'function');

  const r = await service.getQuant('600519', '1W');
  assert.equal(r.symbol, '600519');
  assert.deepEqual(r.stock, payloads.daily.stock);
  assert.equal(r.range, '1W');
  assert.equal(r.adjustment, 'qfq');
  // asOf 来自数据源（可能很旧），fetchedAt 是响应组装时刻，两者不可混淆。
  assert.equal(r.asOf, '2020-01-02T15:00:00+08:00');
  assert.equal(r.fetchedAt, new Date(CLOCK0).toISOString());
  assert.equal(r.candles.length, 5);
  assert.deepEqual(r.candles.map((c) => c.date), [dayAt(315), dayAt(316), dayAt(317), dayAt(318), dayAt(319)]);
  assert.equal(r.candles[0].close, 110);

  const full = calculateIndicators(payloads.daily.candles);
  assert.deepEqual(r.indicators, sliceIndicators(full, 5));
  for (const key of ['ma5', 'ma20', 'ma60', 'volumeMa5', 'volumeMa20', 'rsi14']) {
    assert.equal(r.indicators[key].length, 5, key);
    assert.deepEqual(r.indicators[key], full[key].slice(-5), key);
  }
  for (const key of ['dif', 'dea', 'histogram']) assert.equal(r.indicators.macd[key].length, 5);
  for (const key of ['middle', 'upper', 'lower']) assert.equal(r.indicators.boll[key].length, 5);
  // 指标在完整数据上算：1W 的第一根已经有 MA20/MA60/RSI/BOLL（不是从窗口内重新预热成 null）。
  assert.notEqual(r.indicators.ma20[0], null);
  assert.notEqual(r.indicators.ma60[0], null);
  assert.notEqual(r.indicators.ma60[0], null);
  assert.notEqual(r.indicators.rsi14[0], null);
  assert.notEqual(r.indicators.boll.middle[0], null);
  assert.notEqual(r.indicators.macd.dif[0], null);
  assert.equal(r.indicators.macd.histogram.length, 5);

  // 关键回归：信号必须先在完整 320 根上 detect，再保留可见日期；窗口首日 315 的放量/涨停不能丢。
  assert.equal(r.signals.length, 2);
  assert.deepEqual([...r.signals.map((s) => s.type)].sort(), ['limit_up', 'volume_spike']);
  for (const signal of r.signals) assert.equal(signal.date, dayAt(315));
  const spike = r.signals.find((s) => s.type === 'volume_spike');
  assert.equal(spike.value, 1.8);
  assert.equal(spike.label, '放量');
  const limitUp = r.signals.find((s) => s.type === 'limit_up');
  assert.equal(limitUp.label, '涨停');
  approx(limitUp.value, 10, 1e-4);
  // 对照：若误在 1W 的 5 根上直接 detectSignals，则完全没有这两个信号。
  assert.equal(detectSignals(r.candles, { symbol: '600519' }).length, 0);
  assert.equal(full && detectSignals(payloads.daily.candles, { symbol: '600519' }).length, 2);

  assert.equal(r.benchmark.symbol, '000001');
  assert.equal(r.benchmark.name, '上证指数');
  assert.equal(r.benchmark.points.length, 5);
  assert.deepEqual(r.benchmark.points.map((p) => p.date), r.candles.map((c) => c.date));
  assert.equal(r.benchmark.points[0].stock, 0);
  assert.equal(r.benchmark.points[0].index, 0);
  assert.equal(r.benchmark.points[0].relative, 0);
  for (const point of r.benchmark.points) {
    approx(point.relative, point.stock - point.index, 1e-9);
    assert.ok(Number.isFinite(point.stock) && Number.isFinite(point.index));
  }

  assert.equal(r.fundFlow.provider, 'eastmoney');
  assert.equal(r.fundFlow.status, 'ok');
  assert.equal(r.fundFlow.points.length, 5);
  assert.deepEqual(r.fundFlow.points.map((p) => p.date), r.candles.map((c) => c.date));
  assert.deepEqual(r.metadata, {
    dailyProvider: 'tencent',
    benchmarkProvider: 'tencent',
    volumeUnit: 'lots',
    priceUnit: 'CNY',
    cache: { daily: 'miss', benchmark: 'miss', fundFlow: 'miss' },
    warmupBars: 320,
  });
  assert.deepEqual(Object.keys(r).sort(), [
    'adjustment', 'asOf', 'benchmark', 'candles', 'fetchedAt', 'fundFlow', 'indicators', 'metadata', 'range', 'signals', 'stock', 'symbol',
  ]);
  // 可 JSON 序列化，无 NaN/Infinity。
  assert.deepEqual(JSON.parse(JSON.stringify(r)), r);

  // 各周期：撞同一个 symbol 的日线缓存（不重复抓 320 根），切片长度与指标长度一致。
  const expectations = [['1M', 22], ['3M', 66], ['1Y', 252], [undefined, 66]];
  for (const [range, bars] of expectations) {
    const item = await service.getQuant('600519', range);
    assert.equal(item.range, range === undefined ? '3M' : range);
    assert.equal(item.candles.length, bars);
    for (const key of ['ma5', 'ma20', 'ma60', 'volumeMa5', 'volumeMa20', 'rsi14']) assert.equal(item.indicators[key].length, bars);
    for (const key of ['dif', 'dea', 'histogram']) assert.equal(item.indicators.macd[key].length, bars);
    for (const key of ['middle', 'upper', 'lower']) assert.equal(item.indicators.boll[key].length, bars);
    assert.deepEqual(item.candles, payloads.daily.candles.slice(-bars));
    assert.equal(item.signals.length, 2);
    assert.ok(item.signals.every((s) => s.date === dayAt(315)));
    assert.equal(item.benchmark.points.length, bars);
    assert.equal(item.fundFlow.points.length, bars);
    assert.equal(item.metadata.cache.daily, 'hit');
    assert.equal(item.metadata.cache.benchmark, 'hit');
    assert.equal(item.metadata.cache.fundFlow, 'hit');
  }
  // 全部 range 共用一次日线/指数/资金抓取。
  assert.deepEqual(state.calls.daily, ['600519']);
  assert.equal(state.calls.benchmark, 1);
  assert.deepEqual(state.calls.fundFlow, ['600519']);

  // 时钟推进后命中仍是 hit，fetchedAt 反映本次响应时刻。
  clock.now = CLOCK0 + 5000;
  const hit = await service.getQuant('600519', '1W');
  assert.equal(hit.metadata.cache.daily, 'hit');
  assert.equal(hit.fetchedAt, new Date(CLOCK0 + 5000).toISOString());
  assert.equal(hit.asOf, '2020-01-02T15:00:00+08:00');
  assert.deepEqual(state.calls.daily, ['600519']);
});

test('service: metadata 的 dailyProvider/benchmarkProvider 透传实际来源，缺省回落 tencent', async () => {
  // 日线/指数实际回退到东财：metadata 必须如实透传 payload.provider，而非写死 tencent。
  const payloads = buildPayloads();
  payloads.daily.provider = 'eastmoney';
  payloads.benchmark.provider = 'eastmoney';
  const setup = makeSetup({ payloads });
  const r = await setup.service.getQuant('600519', '1W');
  assert.equal(r.metadata.dailyProvider, 'eastmoney');
  assert.equal(r.metadata.benchmarkProvider, 'eastmoney');
  assert.equal(r.metadata.volumeUnit, 'lots');
  assert.equal(r.metadata.priceUnit, 'CNY');
  assert.equal(r.metadata.warmupBars, 320);
  assert.deepEqual(r.metadata.cache, { daily: 'miss', benchmark: 'miss', fundFlow: 'miss' });

  // 命中缓存后仍保留实际来源（来源字段由缓存的 payload 决定，不是只在 miss 时碰巧正确）。
  const hit = await setup.service.getQuant('600519', '1W');
  assert.equal(hit.metadata.dailyProvider, 'eastmoney');
  assert.equal(hit.metadata.benchmarkProvider, 'eastmoney');
  assert.equal(hit.metadata.cache.daily, 'hit');
  assert.equal(hit.metadata.cache.benchmark, 'hit');

  // 两源可以各自不同：日线腾讯、指数东财时不得互相覆盖或互换。
  const mixed = buildPayloads();
  mixed.daily.provider = 'tencent';
  mixed.benchmark.provider = 'eastmoney';
  const setupMixed = makeSetup({ payloads: mixed });
  const rMixed = await setupMixed.service.getQuant('600519', '1W');
  assert.equal(rMixed.metadata.dailyProvider, 'tencent');
  assert.equal(rMixed.metadata.benchmarkProvider, 'eastmoney');

  // provider 字段缺失（或为空串）时回落 tencent。
  const missing = buildPayloads();
  delete missing.daily.provider;
  missing.benchmark.provider = '';
  const setupMissing = makeSetup({ payloads: missing });
  const rMissing = await setupMissing.service.getQuant('600519', '1W');
  assert.equal(rMissing.metadata.dailyProvider, 'tencent');
  assert.equal(rMissing.metadata.benchmarkProvider, 'tencent');

  // 指数源失败/无实际 provider 可透传时 benchmarkProvider 回落 tencent；日线来源仍按实际值。
  const payloadsFail = buildPayloads();
  payloadsFail.daily.provider = 'eastmoney';
  const setupFail = makeSetup({ payloads: payloadsFail });
  setupFail.state.handlers.fetchBenchmark = async () => {
    throw providerError('PROVIDER_HTTP_ERROR');
  };
  const rFail = await setupFail.service.getQuant('600519', '1W');
  assert.equal(rFail.metadata.dailyProvider, 'eastmoney');
  assert.equal(rFail.metadata.benchmarkProvider, 'tencent');
  assert.equal(rFail.metadata.cache.benchmark, 'unavailable');
  assert.deepEqual(rFail.benchmark, { symbol: '000001', name: '上证指数', points: [] });
});

// ---------------------------------------------------------------------------
// 2. 参数校验
// ---------------------------------------------------------------------------

test('service: 未知 symbol/非法 range 返回 400 量化错误且不触发 provider', async () => {
  const { service, state } = makeSetup();
  for (const symbol of ['600519 ', ' 600519', '', '000002', 'AAPL', 'sh600519', null, undefined, NaN, Infinity, 600519.5, true, {}, ['600519']]) {
    const error = await expectQuantError(service.getQuant(symbol, '1W'), 400, 'INVALID_SYMBOL');
    assert.ok(error.message.length > 0);
    assert.deepEqual(error.toJSON(), { error: { code: 'INVALID_SYMBOL', message: error.message } });
  }
  for (const range of ['2W', '1D', '6M', '3m', '1w', '', ' 1W', '1W ', null, 5, {}, ['1W']]) {
    await expectQuantError(service.getQuant('600519', range), 400, 'INVALID_RANGE');
  }
  assert.deepEqual(state.calls.daily, []);
  assert.equal(state.calls.benchmark, 0);
  assert.equal(state.calls.fundFlow.length, 0);
  // 直接调用 service 时有限数字 symbol 归一化为字符串（HTTP 层永远是字符串）；小数数字仍非法。
  const numeric = await service.getQuant(600519, '1W');
  assert.equal(numeric.symbol, '600519');
  assert.equal(numeric.candles.length, 5);
  assert.deepEqual(state.calls.daily, ['600519']);
  // 缺省 range = 3M。
  const def = await service.getQuant('600519');
  assert.equal(def.range, '3M');
  assert.equal(def.candles.length, 66);
  assert.deepEqual(state.calls.daily, ['600519']);
});

// ---------------------------------------------------------------------------
// 3. 指数对比数学
// ---------------------------------------------------------------------------

test('service: benchmark 只在可见窗口取共同交易日，首共同日为 0，relative=stock-index', async () => {
  const dates = Array.from({ length: 5 }, (_, i) => dayAt(10 + i));
  const payloads = buildPayloads();
  payloads.daily.candles = candlesFromCloses([100, 110, 99, 121, 120], dates);
  payloads.benchmark.candles = benchmarkRows([
    [dayAt(8), 9999], // 窗口前，必须忽略
    [dates[0], 200],
    [dates[1], 204],
    // dates[2] 缺失 → 无共同交易日，跳过
    [dates[3], 198],
    [dates[4], 210],
  ]);
  const { service, state } = makeSetup({ payloads });
  const r = await service.getQuant('600519', '1W');
  assert.deepEqual(r.benchmark.points.map((p) => p.date), [dates[0], dates[1], dates[3], dates[4]]);
  const expectedStock = [0, 10, 21, 20];
  const expectedIndex = [0, 2, -1, 5];
  const expectedRelative = [0, 8, 22, 15];
  r.benchmark.points.forEach((point, i) => {
    approx(point.stock, expectedStock[i], 1e-6);
    approx(point.index, expectedIndex[i], 1e-6);
    approx(point.relative, expectedRelative[i], 1e-6);
    approx(point.relative, point.stock - point.index, 1e-9);
  });
  assert.equal(state.calls.benchmark, 1);

  // 若首个可见日没有指数数据：基准改为首个共同交易日（dates[1]）。
  const payloads2 = buildPayloads();
  payloads2.daily.candles = candlesFromCloses([100, 110, 99, 121, 120], dates);
  payloads2.benchmark.candles = benchmarkRows([[dayAt(7), 5000], [dates[1], 204], [dates[3], 198], [dates[4], 210]]);
  const setup2 = makeSetup({ payloads: payloads2 });
  const r2 = await setup2.service.getQuant('600519', '1W');
  assert.deepEqual(r2.benchmark.points.map((p) => p.date), [dates[1], dates[3], dates[4]]);
  const stockBase = [0, (121 / 110 - 1) * 100, (120 / 110 - 1) * 100];
  const indexBase = [0, (198 / 204 - 1) * 100, (210 / 204 - 1) * 100];
  r2.benchmark.points.forEach((point, i) => {
    approx(point.stock, stockBase[i], 1e-6);
    approx(point.index, indexBase[i], 1e-6);
    approx(point.relative, stockBase[i] - indexBase[i], 1e-6);
  });
  assert.equal(r2.benchmark.points[0].stock, 0);
  assert.equal(r2.benchmark.points[0].index, 0);
  assert.equal(r2.benchmark.points[0].relative, 0);
});

test('service: benchmark 无共同日/无数据/请求失败时 points=[]，主K线仍 200 正常', async () => {
  const payloads = buildPayloads();
  payloads.benchmark.candles = benchmarkRows([[dayAt(1), 100], [dayAt(2), 101], [dayAt(3), 102]]);
  const setup = makeSetup({ payloads });
  const r = await setup.service.getQuant('600519', '1W');
  assert.deepEqual(r.benchmark, { symbol: '000001', name: '上证指数', points: [] });
  assert.equal(r.candles.length, 5);
  assert.equal(r.fundFlow.status, 'ok');

  const payloadsBad = buildPayloads();
  payloadsBad.benchmark = { symbol: '000001', name: '上证指数', candles: null, asOf: null, provider: 'tencent' };
  const setupBad = makeSetup({ payloads: payloadsBad });
  const rBad = await setupBad.service.getQuant('600519', '1W');
  assert.deepEqual(rBad.benchmark.points, []);
  assert.equal(rBad.metadata.cache.benchmark, 'unavailable');
  assert.equal(rBad.fundFlow.status, 'ok');

  const payloadsFail = buildPayloads();
  const setupFail = makeSetup({ payloads: payloadsFail });
  setupFail.state.handlers.fetchBenchmark = async () => {
    throw providerError('PROVIDER_HTTP_ERROR');
  };
  const rFail = await setupFail.service.getQuant('600519', '1W');
  assert.deepEqual(rFail.benchmark, { symbol: '000001', name: '上证指数', points: [] });
  assert.equal(rFail.metadata.cache.benchmark, 'unavailable');
  assert.equal(rFail.candles.length, 5);
  assert.equal(rFail.fundFlow.status, 'ok');
  assert.equal(rFail.fundFlow.points.length, 5);
});

// ---------------------------------------------------------------------------
// 4. 资金流过滤、null 保留、失败降级与负缓存恢复
// ---------------------------------------------------------------------------

test('service: fundFlow 只保留可见日期、缺日不补、null 不转 0、0 仍为 0', async () => {
  const payloads = buildPayloads();
  payloads.fundFlow.points = [
    { date: dayAt(314), mainNet: 1, smallNet: 1, mediumNet: 1, largeNet: 1, superLargeNet: 1 }, // 窗口前一天，排除
    { date: dayAt(315), mainNet: 100, smallNet: -20, mediumNet: 0, largeNet: 50, superLargeNet: 30 },
    { date: dayAt(316), mainNet: null, smallNet: null, mediumNet: null, largeNet: null, superLargeNet: null },
    { date: dayAt(317), mainNet: 0, smallNet: 0, mediumNet: 0, largeNet: 0, superLargeNet: 0 },
    // dayAt(318) 缺失：不补点
    { date: dayAt(319), mainNet: -1000000.5, smallNet: -2.5, mediumNet: 3, largeNet: -4, superLargeNet: 5 },
    { date: dayAt(320), mainNet: 777, smallNet: 0, mediumNet: 0, largeNet: 0, superLargeNet: 0 }, // 窗口后，排除
  ];
  const { service } = makeSetup({ payloads });
  const r = await service.getQuant('600519', '1W');
  assert.equal(r.fundFlow.provider, 'eastmoney');
  assert.equal(r.fundFlow.status, 'ok');
  assert.deepEqual(r.fundFlow.points.map((p) => p.date), [dayAt(315), dayAt(316), dayAt(317), dayAt(319)]);
  assert.deepEqual(r.fundFlow.points[0], { date: dayAt(315), mainNet: 100, smallNet: -20, mediumNet: 0, largeNet: 50, superLargeNet: 30 });
  for (const key of ['mainNet', 'smallNet', 'mediumNet', 'largeNet', 'superLargeNet']) {
    assert.equal(r.fundFlow.points[1][key], null, `${key} null must stay null`);
    assert.equal(r.fundFlow.points[2][key], 0, `${key} zero must stay zero`);
  }
  assert.equal(r.fundFlow.points[3].mainNet, -1000000.5);
  assert.ok(!r.fundFlow.points.some((p) => p.date === dayAt(314) || p.date === dayAt(318) || p.date === dayAt(320)));
  assert.deepEqual(JSON.parse(JSON.stringify(r.fundFlow.points[1])), r.fundFlow.points[1]);
});

test('service: 资金流失败/空数据时降级 unavailable，主响应成功；5s 负缓存后可恢复', async () => {
  const { service, state, clock } = makeSetup({ payloads: buildPayloads() });
  let fail = true;
  state.handlers.fetchFundFlow = async () => {
    if (fail) throw providerError('PROVIDER_HTTP_ERROR');
    return structuredClone(state.handlers.payloads ?? buildPayloads().fundFlow);
  };
  state.handlers.payloads = buildPayloads().fundFlow;
  const r = await service.getQuant('600519', '1W');
  assert.equal(r.candles.length, 5);
  assert.deepEqual(r.benchmark.points.length, 5);
  assert.deepEqual(r.fundFlow, { provider: 'eastmoney', status: 'unavailable', points: [] });
  assert.equal(r.metadata.cache.fundFlow, 'unavailable');
  assert.equal(state.calls.fundFlow.length, 1);

  // 5s 内再次请求：资金流负缓存命中，不再打上游；其余源正常缓存命中。
  clock.now = CLOCK0 + 4999;
  const r2 = await service.getQuant('600519', '1W');
  assert.equal(r2.fundFlow.status, 'unavailable');
  assert.equal(r2.metadata.cache.fundFlow, 'unavailable');
  assert.equal(state.calls.fundFlow.length, 1);
  assert.equal(r2.metadata.cache.daily, 'hit');
  assert.equal(state.calls.daily.length, 1);

  // 过 5s 负缓存后恢复，主K线仍是同一份 30s TTL 缓存。
  fail = false;
  clock.now = CLOCK0 + 5001;
  const r3 = await service.getQuant('600519', '1W');
  assert.equal(r3.fundFlow.status, 'ok');
  assert.equal(r3.fundFlow.points.length, 5);
  assert.equal(r3.metadata.cache.fundFlow, 'miss');
  assert.equal(r3.metadata.cache.daily, 'hit');
  assert.equal(state.calls.fundFlow.length, 2);
  assert.equal(state.calls.daily.length, 1);
});

test('service: 资金流来源成功但可见 points 为空/全在窗口外 → status=unavailable，缓存状态如实记录', async () => {
  const cases = [
    { label: '空 points', points: [] },
    {
      label: '全在可见窗口外',
      points: [
        { date: dayAt(0), mainNet: 1, smallNet: 1, mediumNet: 1, largeNet: 1, superLargeNet: 1 },
        { date: dayAt(314), mainNet: 2, smallNet: 2, mediumNet: 2, largeNet: 2, superLargeNet: 2 },
        { date: dayAt(320), mainNet: 3, smallNet: 3, mediumNet: 3, largeNet: 3, superLargeNet: 3 },
      ],
    },
  ];
  for (const item of cases) {
    const payloads = buildPayloads();
    payloads.fundFlow.points = item.points;
    const { service, state, clock } = makeSetup({ payloads });

    const r1 = await service.getQuant('600519', '1W');
    assert.equal(r1.candles.length, 5, item.label);
    assert.equal(r1.benchmark.points.length, 5, item.label);
    assert.deepEqual(
      r1.fundFlow,
      { provider: 'eastmoney', status: 'unavailable', points: [] },
      `${item.label}: 无可见资金流点时不得标 ok`,
    );
    assert.equal(r1.metadata.cache.fundFlow, 'miss', `${item.label}: 首次抓取来源成功，缓存应如实记 miss 而非 unavailable`);
    assert.equal(r1.metadata.cache.daily, 'miss');
    assert.equal(r1.metadata.cache.benchmark, 'miss');
    assert.equal(state.calls.fundFlow.length, 1);

    // 30s TTL 内再次请求：资金流状态仍 unavailable，但来源结果确实来自缓存，cache 必须记 hit。
    clock.now = CLOCK0 + 2000;
    const r2 = await service.getQuant('600519', '1W');
    assert.deepEqual(r2.fundFlow, { provider: 'eastmoney', status: 'unavailable', points: [] }, item.label);
    assert.equal(r2.metadata.cache.fundFlow, 'hit', `${item.label}: 缓存命中应如实记 hit`);
    assert.equal(r2.metadata.cache.daily, 'hit');
    assert.equal(r2.metadata.cache.benchmark, 'hit');
    assert.equal(state.calls.fundFlow.length, 1, `${item.label}: 不应因可见点为空反复抓取资金流`);
  }
});
// ---------------------------------------------------------------------------
// 5. 单飞、TTL、超时、取消
// ---------------------------------------------------------------------------

test('service: 同 symbol 并发单飞（三源各一次），首个 miss 其余 hit；30s TTL 过期后重取', async () => {
  const { service, state, clock, payloads } = makeSetup();
  const gate = deferred();
  const original = payloads.daily;
  state.handlers.fetchDaily = async () => {
    await gate.promise;
    return structuredClone(original);
  };
  const p1 = service.getQuant('600519', '1W');
  const p2 = service.getQuant('600519', '1M');
  await flush();
  assert.deepEqual(state.calls.daily, ['600519'], 'two concurrent callers share one daily fetch');
  assert.equal(state.calls.benchmark, 1);
  assert.equal(state.calls.fundFlow.length, 1);
  gate.resolve();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.candles.length, 5);
  assert.equal(r2.candles.length, 22);
  assert.equal(r1.metadata.cache.daily, 'miss');
  assert.equal(r2.metadata.cache.daily, 'hit');
  assert.equal(r1.metadata.cache.benchmark, 'miss');
  assert.equal(r2.metadata.cache.benchmark, 'hit');
  assert.equal(r1.metadata.cache.fundFlow, 'miss');
  assert.equal(r2.metadata.cache.fundFlow, 'hit');
  assert.deepEqual(r1.candles, r2.candles.slice(-5));
  delete state.handlers.fetchDaily;

  const r3 = await service.getQuant('600519', '3M');
  assert.equal(r3.metadata.cache.daily, 'hit');
  assert.equal(r3.metadata.cache.benchmark, 'hit');
  assert.equal(r3.metadata.cache.fundFlow, 'hit');
  assert.deepEqual(state.calls.daily, ['600519']);
  assert.equal(state.calls.benchmark, 1);
  assert.equal(state.calls.fundFlow.length, 1);

  // 30s TTL 内（差 1ms）仍命中。
  clock.now = CLOCK0 + 29999;
  const r4 = await service.getQuant('600519', '1W');
  assert.equal(r4.metadata.cache.daily, 'hit');
  assert.equal(r4.metadata.cache.benchmark, 'hit');
  assert.equal(r4.metadata.cache.fundFlow, 'hit');
  assert.equal(state.calls.daily.length, 1);
  // 到达 30s 过期点：三源都重新抓取，返回 miss。
  clock.now = CLOCK0 + 30000;
  const r5 = await service.getQuant('600519', '1W');
  assert.equal(r5.metadata.cache.daily, 'miss');
  assert.equal(r5.metadata.cache.benchmark, 'miss');
  assert.equal(r5.metadata.cache.fundFlow, 'miss');
  assert.equal(state.calls.daily.length, 2);
  assert.equal(state.calls.benchmark, 2);
  assert.equal(state.calls.fundFlow.length, 2);
  assert.equal(r5.candles.length, 5);
  assert.equal(r5.fetchedAt, new Date(CLOCK0 + 30000).toISOString());
});

test('service: 等待超过 maxWaitMs 返回 429 QUANT_BUSY/Retry-After；不取消 in-flight，完成后仍入缓存', async () => {
  const { service, state, payloads } = makeSetup({ serviceOptions: { maxWaitMs: 30 } });
  const gate = deferred();
  state.handlers.fetchDaily = async () => {
    await gate.promise;
    return structuredClone(payloads.daily);
  };
  const started = Date.now();
  const error = await expectQuantError(service.getQuant('600519', '1W'), 429, 'QUANT_BUSY');
  assert.ok(Date.now() - started >= 20, 'should wait until deadline before 429');
  assert.equal(error.retryAfterSeconds, 1);
  assert.deepEqual(error.toJSON(), { error: { code: 'QUANT_BUSY', message: error.message, retryAfterSeconds: 1 } });
  assert.equal(state.calls.daily.length, 1);

  gate.resolve();
  await flush();
  // 底层请求仍完成并回填缓存；下一次调用即使 maxWait 很小也可以直接命中。
  const r = await service.getQuant('600519', '1W');
  assert.equal(r.candles.length, 5);
  assert.equal(r.metadata.cache.daily, 'hit');
  assert.equal(r.metadata.cache.benchmark, 'hit');
  assert.equal(r.metadata.cache.fundFlow, 'hit');
  assert.equal(state.calls.daily.length, 1);
  assert.equal(state.calls.benchmark, 1);
});

test('service: 多个等待者都超时仅各自 429，共享请求不重复；AbortSignal 只中止本等待者', async () => {
  const setup = makeSetup({ serviceOptions: { maxWaitMs: 25 } });
  const gate = deferred();
  setup.state.handlers.fetchDaily = async () => {
    await gate.promise;
    return structuredClone(setup.payloads.daily);
  };
  const results = await Promise.allSettled([setup.service.getQuant('600519', '1W'), setup.service.getQuant('600519', '1W')]);
  assert.equal(results[0].status, 'rejected');
  assert.equal(results[1].status, 'rejected');
  for (const item of results) {
    assert.ok(item.reason instanceof QuantError);
    assert.equal(item.reason.status, 429);
    assert.equal(item.reason.code, 'QUANT_BUSY');
  }
  assert.equal(setup.state.calls.daily.length, 1);
  gate.resolve();
  await flush();
  const after = await setup.service.getQuant('600519', '1W');
  assert.equal(after.metadata.cache.daily, 'hit');
  assert.equal(setup.state.calls.daily.length, 1);

  // 新服务：等待期间外部取消信号 → 499 QUANT_ABORTED；共享抓取继续并缓存。
  const setup2 = makeSetup();
  const gate2 = deferred();
  setup2.state.handlers.fetchDaily = async () => {
    await gate2.promise;
    return structuredClone(setup2.payloads.daily);
  };
  const controller = new AbortController();
  const waiting = setup2.service.getQuant('600519', '1W', { signal: controller.signal });
  await flush();
  controller.abort(new Error('client gone'));
  const abortError = await expectQuantError(waiting, 499, 'QUANT_ABORTED');
  assert.ok(abortError.cause instanceof Error);
  assert.equal(setup2.state.calls.daily.length, 1);
  gate2.resolve();
  await flush();
  const recovered = await setup2.service.getQuant('600519', '1W');
  assert.equal(recovered.candles.length, 5);
  assert.equal(recovered.metadata.cache.daily, 'hit');
  assert.equal(setup2.state.calls.daily.length, 1, 'aborted waiter must not cancel shared fetch');
});

test('service: 已取消的信号不发起任何上游请求', async () => {
  const { service, state } = makeSetup();
  const controller = new AbortController();
  const reason = new Error('already aborted');
  controller.abort(reason);
  const error = await expectQuantError(service.getQuant('600519', '1W', { signal: controller.signal }), 499, 'QUANT_ABORTED');
  assert.equal(error.cause, reason);
  await expectQuantError(service.getIntraday('600519', { signal: controller.signal }), 499, 'QUANT_ABORTED');
  assert.deepEqual(state.calls.daily, []);
  assert.equal(state.calls.benchmark, 0);
  assert.equal(state.calls.fundFlow.length, 0);
  assert.equal(state.calls.intraday.length, 0);
});

test('service: 可降级源超时只耗同一 maxWait 预算，不阻塞主K线、不把它变成失败', async () => {
  const { service, state } = makeSetup({ serviceOptions: { maxWaitMs: 40 } });
  state.handlers.fetchBenchmark = () => new Promise(() => {}); // 永不返回
  state.handlers.fetchFundFlow = async () => {
    await delay(5);
    return structuredClone(buildPayloads().fundFlow);
  };
  const started = Date.now();
  const r = await service.getQuant('600519', '1W');
  const elapsed = Date.now() - started;
  assert.ok(elapsed >= 25, `should wait for optional source up to maxWait (elapsed=${elapsed})`);
  assert.ok(elapsed < 2000, `should not hang (elapsed=${elapsed})`);
  assert.equal(r.candles.length, 5);
  assert.equal(r.metadata.cache.daily, 'miss');
  assert.equal(r.metadata.cache.benchmark, 'unavailable');
  assert.deepEqual(r.benchmark.points, []);
  assert.equal(r.fundFlow.status, 'ok');
  assert.equal(r.fundFlow.points.length, 5);
  assert.equal(r.metadata.cache.fundFlow, 'miss');
});

// ---------------------------------------------------------------------------
// 6. 错误映射与负缓存
// ---------------------------------------------------------------------------

test('service: provider 错误码映射到 504/502/400/499，空数据与非法K线返回 502（非500）', async () => {
  const cases = [
    ['PROVIDER_TIMEOUT', 504, 'QUANT_UPSTREAM_TIMEOUT'],
    ['PROVIDER_HTTP_ERROR', 502, 'QUANT_UPSTREAM_UNAVAILABLE'],
    ['PROVIDER_NETWORK_ERROR', 502, 'QUANT_UPSTREAM_UNAVAILABLE'],
    ['PROVIDER_BAD_RESPONSE', 502, 'QUANT_UPSTREAM_UNAVAILABLE'],
    ['PROVIDER_EMPTY_DATA', 502, 'QUANT_UPSTREAM_UNAVAILABLE'],
    ['PROVIDER_UNKNOWN_SYMBOL', 400, 'INVALID_SYMBOL'],
  ];
  for (const [providerCode, status, code] of cases) {
    const { service, state } = makeSetup();
    const upstream = providerError(providerCode, `upstream ${providerCode}`);
    state.handlers.fetchDaily = async () => {
      throw upstream;
    };
    const error = await expectQuantError(service.getQuant('600519', '1W'), status, code);
    assert.equal(error.cause, upstream);
    assert.equal(error.toJSON().error.code, code);
    assert.equal(error.toJSON().error.retryAfterSeconds, undefined);
  }

  // provider 抛 TimeoutError（name）→ 504。
  {
    const { service, state } = makeSetup();
    const timeout = new Error('timed out');
    timeout.name = 'TimeoutError';
    state.handlers.fetchDaily = async () => {
      throw timeout;
    };
    await expectQuantError(service.getQuant('600519', '1W'), 504, 'QUANT_UPSTREAM_TIMEOUT');
  }
  // 上游 AbortError 不是 502：映射为 QUANT_ABORTED(499)。
  {
    const { service, state } = makeSetup();
    const aborted = new Error('The operation was aborted');
    aborted.name = 'AbortError';
    state.handlers.fetchDaily = async () => {
      throw aborted;
    };
    await expectQuantError(service.getQuant('600519', '1W'), 499, 'QUANT_ABORTED');
  }
  // 未知普通异常（网络层非预期）仍是上游不可用 502。
  {
    const { service, state } = makeSetup();
    state.handlers.fetchDaily = async () => {
      throw new Error('socket exploded');
    };
    await expectQuantError(service.getQuant('600519', '1W'), 502, 'QUANT_UPSTREAM_UNAVAILABLE');
  }
  // 日线空数组。
  {
    const payloads = buildPayloads();
    payloads.daily.candles = [];
    const { service } = makeSetup({ payloads });
    await expectQuantError(service.getQuant('600519', '1W'), 502, 'QUANT_UPSTREAM_UNAVAILABLE');
  }
  // 日线行非法（close=0）由指标校验抛出，服务应映射为 502 而不是 500。
  {
    const payloads = buildPayloads();
    payloads.daily.candles[0] = { ...payloads.daily.candles[0], close: 0 };
    const { service } = makeSetup({ payloads });
    await expectQuantError(service.getQuant('600519', '1W'), 502, 'QUANT_UPSTREAM_UNAVAILABLE');
  }
  // 日线 payload 缺 stock。
  {
    const payloads = buildPayloads();
    delete payloads.daily.stock;
    const { service } = makeSetup({ payloads });
    await expectQuantError(service.getQuant('600519', '1W'), 502, 'QUANT_UPSTREAM_UNAVAILABLE');
  }
});

test('service: 日线失败进入 5s 负缓存，窗口内不再打上游；过期后成功恢复（指数/资金缓存不受影响）', async () => {
  const { service, state, clock, payloads } = makeSetup();
  let fail = true;
  state.handlers.fetchDaily = async () => {
    if (fail) throw providerError('PROVIDER_HTTP_ERROR');
    return structuredClone(payloads.daily);
  };
  await expectQuantError(service.getQuant('600519', '1W'), 502, 'QUANT_UPSTREAM_UNAVAILABLE');
  assert.deepEqual(state.calls.daily, ['600519']);
  assert.equal(state.calls.benchmark, 1);
  assert.equal(state.calls.fundFlow.length, 1);

  clock.now = CLOCK0 + 4000;
  await expectQuantError(service.getQuant('600519', '1W'), 502, 'QUANT_UPSTREAM_UNAVAILABLE');
  assert.deepEqual(state.calls.daily, ['600519'], 'negative cache must suppress upstream retry within 5s');
  assert.equal(state.calls.benchmark, 1);
  assert.equal(state.calls.fundFlow.length, 1);

  fail = false;
  clock.now = CLOCK0 + 5001;
  const r = await service.getQuant('600519', '1W');
  assert.equal(r.candles.length, 5);
  assert.equal(r.metadata.cache.daily, 'miss');
  assert.equal(r.metadata.cache.benchmark, 'hit');
  assert.equal(r.metadata.cache.fundFlow, 'hit');
  assert.deepEqual(state.calls.daily, ['600519', '600519']);
  assert.equal(state.calls.benchmark, 1);
  assert.equal(state.calls.fundFlow.length, 1);
});

test('service: 三源全失败后 5s 内第二次请求命中负缓存，不产生任何 unhandledRejection', async () => {
  const { service, state, clock } = makeSetup();
  state.handlers.fetchDaily = async () => {
    throw providerError('PROVIDER_NETWORK_ERROR');
  };
  state.handlers.fetchBenchmark = async () => {
    throw providerError('PROVIDER_NETWORK_ERROR');
  };
  state.handlers.fetchFundFlow = async () => {
    throw providerError('PROVIDER_NETWORK_ERROR');
  };

  const unhandled = [];
  const onUnhandled = (reason) => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', onUnhandled);
  try {
    // 第一次：三源同时发起并全部失败；日线先抛 502，指数/资金流在后台落负缓存。
    await expectQuantError(service.getQuant('600519', '1W'), 502, 'QUANT_UPSTREAM_UNAVAILABLE');
    await delay(15);
    assert.deepEqual(state.calls.daily, ['600519']);
    assert.equal(state.calls.benchmark, 1);
    assert.equal(state.calls.fundFlow.length, 1);

    // 第二次仍在 5s 负缓存窗口内：三源都直接返回已拒绝的负缓存 Promise。
    // 日线先抛出，此时指数/资金流的 rejected Promise 若未挂处理会触发 unhandledRejection。
    clock.now = CLOCK0 + 4000;
    await expectQuantError(service.getQuant('600519', '1W'), 502, 'QUANT_UPSTREAM_UNAVAILABLE');
    assert.deepEqual(state.calls.daily, ['600519'], '负缓存内不得重抓日线');
    assert.equal(state.calls.benchmark, 1, '负缓存内不得重抓指数');
    assert.equal(state.calls.fundFlow.length, 1, '负缓存内不得重抓资金流');

    await flush();
    await delay(25);
    await flush();
    assert.equal(
      unhandled.length,
      0,
      `三源负缓存不得产生未处理拒绝，实际收到: ${unhandled.map((reason) => reason?.message ?? String(reason)).join('; ')}`,
    );
  } finally {
    process.off('unhandledRejection', onUnhandled);
    await service.close();
  }
});
// ---------------------------------------------------------------------------
// 7. 分时
// ---------------------------------------------------------------------------

test('service: 分时响应透传点集/业务日/均价，15s TTL 独立于日线，命中仍刷新 fetchedAt', async () => {
  const { service, state, clock, payloads } = makeSetup();
  await expectQuantError(service.getIntraday('000002'), 400, 'INVALID_SYMBOL');
  assert.equal(state.calls.intraday.length, 0);

  const r1 = await service.getIntraday('600519');
  assert.equal(r1.symbol, '600519');
  assert.deepEqual(r1.stock, payloads.intraday.stock);
  assert.equal(r1.date, '2026-12-17');
  assert.equal(r1.previousClose, 131.9);
  assert.deepEqual(r1.points, payloads.intraday.points);
  assert.equal(r1.asOf, '2026-12-17T09:33:00+08:00');
  assert.equal(r1.fetchedAt, new Date(CLOCK0).toISOString());
  assert.deepEqual(r1.metadata, {
    provider: 'tencent',
    volumeUnit: 'lots',
    amountUnit: 'CNY',
    cache: { intraday: 'miss' },
  });
  assert.deepEqual(Object.keys(r1).sort(), ['asOf', 'date', 'fetchedAt', 'metadata', 'points', 'previousClose', 'stock', 'symbol']);
  assert.equal(r1.points[0].averagePrice, 132.0);
  assert.equal(r1.points[1].volume, 50);
  assert.deepEqual(state.calls.intraday, ['600519']);

  const r2 = await service.getIntraday('600519');
  assert.equal(r2.metadata.cache.intraday, 'hit');
  assert.deepEqual(state.calls.intraday, ['600519']);
  clock.now = CLOCK0 + 14999;
  const r3 = await service.getIntraday('600519');
  assert.equal(r3.metadata.cache.intraday, 'hit');
  assert.equal(r3.fetchedAt, new Date(CLOCK0 + 14999).toISOString());
  assert.equal(state.calls.intraday.length, 1);
  clock.now = CLOCK0 + 15000;
  const r4 = await service.getIntraday('600519');
  assert.equal(r4.metadata.cache.intraday, 'miss');
  assert.equal(state.calls.intraday.length, 2);
  clock.now = CLOCK0 + 30000;
  const r5 = await service.getIntraday('600519');
  assert.equal(r5.metadata.cache.intraday, 'miss');
  assert.equal(state.calls.intraday.length, 3);

  // 分时与日线缓存互不影响：30s 后一次日线请求照常工作，且不改变分时缓存。
  const daily = await service.getQuant('600519', '1W');
  assert.equal(daily.candles.length, 5);
  assert.equal(state.calls.daily.length, 1);
  assert.equal(state.calls.intraday.length, 3);
  assert.deepEqual(Object.keys(daily.metadata.cache).sort(), ['benchmark', 'daily', 'fundFlow']);
});

test('service: 分时空点集/非数组 → 502；上游错误映射 504/502', async () => {
  const payloadsEmpty = buildPayloads();
  payloadsEmpty.intraday.points = [];
  const setup1 = makeSetup({ payloads: payloadsEmpty });
  await expectQuantError(setup1.service.getIntraday('600519'), 502, 'QUANT_UPSTREAM_UNAVAILABLE');

  const setup2 = makeSetup();
  setup2.state.handlers.fetchIntraday = async () => {
    throw providerError('PROVIDER_TIMEOUT');
  };
  await expectQuantError(setup2.service.getIntraday('600519'), 504, 'QUANT_UPSTREAM_TIMEOUT');

  const setup3 = makeSetup();
  setup3.state.handlers.fetchIntraday = async () => ({ stock: payloadsEmpty.intraday.stock, date: '2026-12-17' });
  await expectQuantError(setup3.service.getIntraday('600519'), 502, 'QUANT_UPSTREAM_UNAVAILABLE');

  // 分时失败短负缓存：5s 内不再请求。
  assert.deepEqual(setup1.state.calls.intraday, ['600519']);
  await expectQuantError(setup1.service.getIntraday('600519'), 502, 'QUANT_UPSTREAM_UNAVAILABLE');
  assert.deepEqual(setup1.state.calls.intraday, ['600519']);
});

// ---------------------------------------------------------------------------
// 8. 缓存隔离、close 与工厂
// ---------------------------------------------------------------------------

test('service: 不同 symbol 的日线/资金流缓存隔离，基准共享；close 清空缓存且幂等可复用', async () => {
  const setup = makeSetup();
  const original = setup.payloads.daily;
  setup.state.handlers.fetchDaily = async (symbol) => {
    const copy = structuredClone(original);
    if (symbol === '000001') {
      copy.stock = stockFor('000001');
      copy.candles = makeLinearDaily(320, { start: 50, step: 0.02, volume: 2000 });
    }
    return copy;
  };
  const a = await setup.service.getQuant('600519', '1W');
  const b = await setup.service.getQuant('000001', '1W');
  assert.equal(a.symbol, '600519');
  assert.equal(a.stock.symbol, '600519');
  assert.equal(a.candles.at(-1).close, 131.9);
  assert.equal(b.symbol, '000001');
  assert.equal(b.stock.symbol, '000001');
  assert.equal(b.candles.at(-1).close, 56.38);
  assert.notDeepEqual(a.indicators.ma5, b.indicators.ma5);
  assert.equal(a.candles.length, 5);
  assert.equal(b.candles.length, 5);
  assert.equal(a.benchmark.points[0].relative, 0);
  assert.equal(b.benchmark.points[0].relative, 0);
  assert.notDeepEqual(a.benchmark.points, b.benchmark.points);
  assert.deepEqual(setup.state.calls.daily, ['600519', '000001']);
  assert.equal(setup.state.calls.benchmark, 1, 'benchmark is global, shared across symbols');
  assert.deepEqual(setup.state.calls.fundFlow, ['600519', '000001']);

  setup.clock.now = CLOCK0 + 10000;
  const a2 = await setup.service.getQuant('600519', '1W');
  assert.equal(a2.stock.symbol, '600519');
  assert.equal(a2.candles.at(-1).close, 131.9);
  assert.equal(a2.metadata.cache.daily, 'hit');
  assert.equal(a2.metadata.cache.benchmark, 'hit');
  assert.equal(a2.metadata.cache.fundFlow, 'hit');
  assert.deepEqual(setup.state.calls.daily, ['600519', '000001'], 'symbol cache keys must not collide');

  await setup.service.close();
  await setup.service.close(); // 幂等
  assert.deepEqual(setup.state.calls.daily, ['600519', '000001'], 'close itself must not hit upstream');
  const a3 = await setup.service.getQuant('600519', '1W');
  assert.equal(a3.candles.length, 5);
  assert.equal(a3.metadata.cache.daily, 'miss');
  assert.equal(a3.metadata.cache.benchmark, 'miss');
  assert.equal(a3.metadata.cache.fundFlow, 'miss');
  assert.deepEqual(setup.state.calls.daily, ['600519', '000001', '600519']);
  assert.equal(setup.state.calls.benchmark, 2);
  assert.equal(setup.state.calls.fundFlow.length, 3);

  // close 之后服务仍可继续复用，不是一次性对象。
  const a4 = await setup.service.getQuant('600519', '1M');
  assert.equal(a4.candles.length, 22);
  assert.equal(a4.metadata.cache.daily, 'hit');
  assert.equal(setup.state.calls.daily.length, 3);
});

test('service: createDefaultQuantService/factory 支持注入，QuantError 序列化与元数据', async () => {
  const { provider, state } = makeFakeProvider();
  const service = createDefaultQuantService({ provider, now: () => CLOCK0 });
  assert.equal(typeof service.getQuant, 'function');
  assert.equal(typeof service.getIntraday, 'function');
  assert.equal(typeof service.close, 'function');
  const r = await service.getQuant('600519', '1W');
  assert.equal(r.candles.length, 5);
  assert.equal(r.fetchedAt, new Date(CLOCK0).toISOString());
  assert.equal(state.calls.daily.length, 1);
  await service.close();

  const error = new QuantError('QUANT_BUSY', 'busy', { status: 429, retryAfterSeconds: 1 });
  assert.equal(isQuantError(error), true);
  assert.equal(isQuantError(new Error('x')), false);
  assert.equal(error.name, 'QuantError');
  assert.deepEqual(error.toJSON(), { error: { code: 'QUANT_BUSY', message: 'busy', retryAfterSeconds: 1 } });
  assert.deepEqual(new QuantError('X', 'm', { status: 400 }).toJSON(), { error: { code: 'X', message: 'm' } });
  assert.equal(new QuantError('X', 'm').status, 500);
  assert.equal('cause' in new QuantError('X', 'm'), false);
  const root = new Error('root');
  assert.equal(new QuantError('X', 'm', { cause: root }).cause, root);
});
