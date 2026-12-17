/**
 * 量化技术指标纯函数单测：已知向量、边界/预热、非法行、信号阈值、切片。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  INDICATOR_PERIODS,
  LIMIT_THRESHOLDS,
  SIGNAL_LABELS,
  VOLUME_SPIKE_RATIO,
  QuantIndicatorError,
  calculateBoll,
  calculateIndicators,
  calculateMacd,
  calculateRsi,
  calculateSignals,
  detectSignals,
  resolveLimitThreshold,
  sliceIndicators,
} from '../quant/indicators.js';

function approx(actual, expected, epsilon = 1e-5) {
  assert.equal(typeof actual, 'number');
  assert.ok(Number.isFinite(actual), `expected finite number, got ${actual}`);
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} should be within ${epsilon} of ${expected}`);
}

function dateAt(i) {
  return new Date(Date.UTC(2025, 0, 1) + i * 86400000).toISOString().slice(0, 10);
}

function candlesFromCloses(closes, { volumes, symbol } = {}) {
  return closes.map((close, i) => ({
    ...(symbol ? { symbol } : {}),
    date: dateAt(i),
    open: close,
    high: Math.max(close * 1.01, close),
    low: Math.min(close * 0.99, close),
    close,
    volume: volumes ? volumes[i] : 1000,
  }));
}

const FLAT60 = candlesFromCloses(new Array(60).fill(100));

test('indicators: 空输入返回等长空数组、不抛错', () => {
  const out = calculateIndicators([]);
  for (const key of ['ma5', 'ma20', 'ma60', 'volumeMa5', 'volumeMa20', 'rsi14']) {
    assert.deepEqual(out[key], []);
  }
  assert.deepEqual(out.macd, { dif: [], dea: [], histogram: [] });
  assert.deepEqual(out.boll, { middle: [], upper: [], lower: [] });
  assert.deepEqual(calculateMacd([]), { dif: [], dea: [], histogram: [] });
  assert.deepEqual(calculateRsi([]), []);
  assert.deepEqual(calculateBoll([]), { middle: [], upper: [], lower: [] });
  assert.deepEqual(detectSignals([]), []);
  assert.deepEqual(calculateIndicators([]).ma5.length, 0);
});

test('indicators: 常量序列的 SMA/MACD/RSI/BOLL 已知向量', () => {
  const out = calculateIndicators(FLAT60);
  assert.equal(out.ma5.length, 60);
  assert.equal(out.ma5[3], null);
  assert.equal(out.ma5[4], 100);
  assert.equal(out.ma20[18], null);
  assert.equal(out.ma20[19], 100);
  assert.equal(out.ma60[58], null);
  assert.equal(out.ma60[59], 100);
  assert.equal(out.volumeMa5[4], 1000);
  assert.equal(out.volumeMa20[19], 1000);
  for (let i = 0; i < 60; i += 1) {
    assert.equal(out.macd.dif[i], 0);
    assert.equal(out.macd.dea[i], 0);
    assert.equal(out.macd.histogram[i], 0);
  }
  for (let i = 0; i < 14; i += 1) assert.equal(out.rsi14[i], null);
  for (let i = 14; i < 60; i += 1) assert.equal(out.rsi14[i], 50);
  for (let i = 0; i < 19; i += 1) {
    assert.equal(out.boll.middle[i], null);
    assert.equal(out.boll.upper[i], null);
    assert.equal(out.boll.lower[i], null);
  }
  for (let i = 19; i < 60; i += 1) {
    assert.equal(out.boll.middle[i], 100);
    assert.equal(out.boll.upper[i], 100);
    assert.equal(out.boll.lower[i], 100);
  }
});

test('indicators: SMA 与总体标准差 BOLL 的手算已知向量', () => {
  const closes = Array.from({ length: 20 }, (_, i) => i + 1);
  const out = calculateIndicators(candlesFromCloses(closes));
  assert.equal(out.ma5[4], 3);
  assert.equal(out.ma5[19], 18);
  assert.equal(out.ma20[19], 10.5);
  const std = Math.sqrt(((20 ** 2 - 1) / 12)); // 1..20 的总体标准差 = sqrt(33.25)
  approx(out.boll.middle[19], 10.5, 1e-8);
  approx(out.boll.upper[19], 10.5 + 2 * std, 1e-5);
  approx(out.boll.lower[19], 10.5 - 2 * std, 1e-5);
  assert.equal(out.boll.upper[18], null);
  // BOLL 用总体标准差（除以 N），不是样本标准差（除以 N-1）。
  assert.ok(out.boll.upper[19] < 10.5 + 2 * Math.sqrt(33.25 * 20 / 19));
});

test('indicators: 单调涨跌的 RSI 与手工参考实现一致', () => {
  const up = calculateRsi(Array.from({ length: 20 }, (_, i) => 10 + i));
  for (let i = 0; i < 14; i += 1) assert.equal(up[i], null);
  for (let i = 14; i < 20; i += 1) assert.equal(up[i], 100);
  const down = calculateRsi(Array.from({ length: 20 }, (_, i) => 30 - i));
  for (let i = 14; i < 20; i += 1) assert.equal(down[i], 0);
  const flat = calculateRsi(new Array(20).fill(5));
  for (let i = 14; i < 20; i += 1) assert.equal(flat[i], 50);

  // 独立按 Wilder 定义手算：closes = 10, 11, 10, ... 交替 +1/-1。
  const closes = [10, 11, 10, 11, 10, 11, 10, 11, 10, 11, 10, 11, 10, 11, 10, 11];
  let avgGain = 7 / 14; // 14 个涨跌中 7 次 +1
  let avgLoss = 7 / 14;
  const expected = [null, null, null, null, null, null, null, null, null, null, null, null, null, null, 50];
  for (let i = 15; i < closes.length; i += 1) {
    const diff = closes[i] - closes[i - 1];
    avgGain = (avgGain * 13 + Math.max(diff, 0)) / 14;
    avgLoss = (avgLoss * 13 + Math.max(-diff, 0)) / 14;
    expected.push(100 - 100 / (1 + avgGain / avgLoss));
  }
  const actual = calculateRsi(closes);
  assert.equal(actual.length, closes.length);
  expected.forEach((value, i) => {
    if (value === null) assert.equal(actual[i], null);
    else approx(actual[i], value, 1e-4);
  });
  // 第 15 项（index 14）必须已经存在；第 13 项仍为 null。
  assert.ok(actual[14] !== null);
  assert.equal(actual[13], null);
  // 不够 14 个涨跌时全部 null。
  assert.deepEqual(calculateRsi([1, 2, 3]), [null, null, null]);
});

test('indicators: MACD 自定周期的手算向量（EMA 首值初始化 + histogram 2*(DIF-DEA)）', () => {
  const out = calculateMacd([10, 12, 11, 13], { fast: 2, slow: 3, signal: 2 });
  const expectedDif = [0, 0.333333, 0.111111, 0.37037];
  const expectedDea = [0, 0.222222, 0.148148, 0.296296];
  const expectedHist = [0, 0.222222, -0.074074, 0.148148];
  out.dif.forEach((value, i) => approx(value, expectedDif[i], 2e-5));
  out.dea.forEach((value, i) => approx(value, expectedDea[i], 2e-5));
  out.histogram.forEach((value, i) => approx(value, expectedHist[i], 2e-5));
  for (let i = 0; i < 4; i += 1) approx(out.histogram[i], 2 * (out.dif[i] - out.dea[i]), 2e-5);
  // 默认参数 12/26/9 时，上涨早期 DIF 应为正且 DEA 跟随。
  const rising = calculateIndicators(candlesFromCloses(Array.from({ length: 60 }, (_, i) => 10 + i * 0.5)));
  assert.ok(rising.macd.dif[59] > 0);
  assert.ok(rising.macd.dea[59] > 0);
  approx(rising.macd.histogram[59], 2 * (rising.macd.dif[59] - rising.macd.dea[59]), 1e-4);
});

test('indicators: 预热长度（不足周期为 null，满周期首个非 null）', () => {
  const n = 60;
  const candles = candlesFromCloses(Array.from({ length: n }, (_, i) => 20 + i * 0.1));
  const out = calculateIndicators(candles);
  for (const [key, period] of Object.entries({ ma5: 5, ma20: 20, ma60: 60, volumeMa5: 5, volumeMa20: 20, rsi14: 14, 'boll.middle': 20 })) {
    const value = key.startsWith('boll.') ? out.boll[key.split('.')[1]] : out[key];
    assert.equal(value.length, n, key);
    for (let i = 0; i < period - 1; i += 1) assert.equal(value[i], null, `${key} index ${i} should be null`);
    if (key !== 'ma60' && key !== 'volumeMa20' && key !== 'rsi14') assert.ok(value[period - 1] !== null, `${key} at period-1 should exist`);
  }
  assert.equal(out.ma60[58], null);
  assert.ok(out.ma60[59] !== null);
  assert.equal(out.rsi14[13], null);
  assert.ok(out.rsi14[14] !== null);
  assert.equal(out.boll.upper[18], null);
  assert.ok(out.boll.upper[19] !== null);
  // 全部数组与输入等长；不修改输入。
  const snapshot = JSON.stringify(candles);
  calculateIndicators(candles);
  assert.equal(JSON.stringify(candles), snapshot);
  assert.equal(out.macd.dif.length, n);
  assert.equal(out.macd.dea.length, n);
  assert.equal(out.macd.histogram.length, n);
  assert.equal(out.boll.upper.length, n);
  assert.equal(out.boll.lower.length, n);
  assert.equal(INDICATOR_PERIODS.macdFast, 12);
  assert.equal(INDICATOR_PERIODS.rsi, 14);
});

test('signals: 放量阈值含等于、量比 1.8、方向、标签；不满足不触发', () => {
  const base = [1, 2, 3, 4, 5].map((i) => ({ date: dateAt(i), close: 10, volume: 100 }));
  const hit = [...base, { date: dateAt(6), close: 11, volume: 180 }];
  const signals = detectSignals(hit, { symbol: '600519' });
  const spike = signals.find((s) => s.type === 'volume_spike');
  assert.ok(spike, 'should detect volume_spike at exactly 1.8x');
  assert.deepEqual(spike, { date: dateAt(6), type: 'volume_spike', direction: 'up', value: 1.8, label: '放量' });
  const limitUp = signals.find((s) => s.type === 'limit_up');
  assert.ok(limitUp);
  approx(limitUp.value, 10, 1e-4);
  assert.equal(limitUp.direction, 'up');
  assert.equal(limitUp.label, '涨停');
  assert.equal(signals.filter((s) => s.date === dateAt(6)).length, 2);

  const below = [...base, { date: dateAt(6), close: 10, volume: 180 - 0.01 }];
  assert.equal(detectSignals(below, { symbol: '600519' }).filter((s) => s.type === 'volume_spike').length, 0);
  const zeroBase = [...new Array(5).fill(0).map((_, i) => ({ date: dateAt(i), close: 10, volume: 0 })), { date: dateAt(5), close: 10, volume: 5000 }];
  assert.equal(detectSignals(zeroBase).filter((s) => s.type === 'volume_spike').length, 0, '零均量不得触发/除零');
  // 前 5 日均量不含当日：前 5 个 100，第 6 个 180 触发；前 5 根内无信号。
  assert.notEqual(VOLUME_SPIKE_RATIO, undefined);
  assert.equal(SIGNAL_LABELS.volume_spike, '放量');
});

test('signals: 主板 ±9.8%、创业板 300/301 ±19.8% 阈值与涨跌方向', () => {
  const two = (close1, close2, symbol) => detectSignals(
    [
      { date: '2026-12-16', close: close1, volume: 100, ...(symbol ? { symbol } : {}) },
      { date: '2026-12-17', close: close2, volume: 100 },
    ],
    { symbol },
  );
  const mainUp = two(100, 109.8, '600519');
  assert.equal(mainUp.length, 1);
  assert.equal(mainUp[0].type, 'limit_up');
  assert.equal(mainUp[0].direction, 'up');
  approx(mainUp[0].value, 9.8, 1e-4);
  assert.equal(mainUp[0].label, '涨停');
  assert.equal(two(100, 109.79, '600519').length, 0);
  assert.equal(two(100, 90.2, '600519')[0].type, 'limit_down');
  assert.equal(two(100, 90.2, '600519')[0].direction, 'down');
  assert.equal(two(100, 90.2, '600519')[0].label, '跌停');
  approx(two(100, 90.2, '600519')[0].value, -9.8, 1e-4);
  assert.equal(two(100, 90.21, '600519').length, 0);
  // 创业板 19.8% 才触发；+10% 不是涨停。
  assert.equal(two(100, 110, '300750').length, 0);
  const growthUp = two(100, 119.8, '300750');
  assert.equal(growthUp.filter((s) => s.type === 'limit_up').length, 1);
  assert.equal(two(100, 119.79, '300750').filter((s) => s.type === 'limit_up').length, 0);
  assert.equal(two(100, 80.2, '300750').filter((s) => s.type === 'limit_down').length, 1);
  assert.equal(resolveLimitThreshold('300750'), LIMIT_THRESHOLDS.chinext);
  assert.equal(resolveLimitThreshold('301001'), LIMIT_THRESHOLDS.chinext);
  assert.equal(resolveLimitThreshold('sh600519'), LIMIT_THRESHOLDS.main);
  assert.equal(resolveLimitThreshold('000001'), LIMIT_THRESHOLDS.main);
  assert.equal(resolveLimitThreshold(undefined), LIMIT_THRESHOLDS.main);
});

test('signals: 信号按日期升序、窗口尾部日期正确；窗口起始日可以引用窗口前数据', () => {
  const candles = [];
  for (let i = 0; i < 20; i += 1) candles.push({ date: dateAt(i), close: 100, volume: 100 });
  // 第 16 根（index 15）放量且涨停；它位于最后 5 根窗口的起始日，依赖 index 10..14 的均量。
  candles[15] = { date: dateAt(15), close: 110, volume: 180 };
  candles[16] = { date: dateAt(16), close: 110.5, volume: 100 };
  const signals = detectSignals(candles, { symbol: '600519' });
  const at15 = signals.filter((s) => s.date === dateAt(15));
  assert.equal(at15.filter((s) => s.type === 'volume_spike').length, 1);
  assert.equal(at15.filter((s) => s.type === 'limit_up').length, 1);
  const dates = signals.map((s) => s.date);
  assert.deepEqual([...dates].sort(), dates, 'signals must be ascending by date');
  // 若只拿最后 5 根直接算，index 0 没有前 5 日均量 -> 不会有信号（service 回归见 service 测试）。
  const windowOnly = detectSignals(candles.slice(-5), { symbol: '600519' });
  assert.equal(windowOnly.filter((s) => s.date === dateAt(15)).length, 0);
  assert.equal(calculateSignals, detectSignals);
});

test('sliceIndicators: 只切尾部、保持等长、返回新数组、不修改原对象，边界 count', () => {
  const candles = candlesFromCloses(Array.from({ length: 65 }, (_, i) => 50 + Math.sin(i / 3) * 5 + i * 0.2));
  const full = calculateIndicators(candles);
  const snapshot = JSON.stringify(full);
  const sliced = sliceIndicators(full, 5);
  assert.equal(JSON.stringify(full), snapshot, 'original indicators must not be mutated');
  for (const key of ['ma5', 'ma20', 'ma60', 'volumeMa5', 'volumeMa20', 'rsi14']) {
    assert.equal(sliced[key].length, 5);
    assert.deepEqual(sliced[key], full[key].slice(-5));
    assert.notEqual(sliced[key], full[key]);
  }
  for (const key of ['dif', 'dea', 'histogram']) {
    assert.equal(sliced.macd[key].length, 5);
    assert.deepEqual(sliced.macd[key], full.macd[key].slice(-5));
    assert.notEqual(sliced.macd[key], full.macd[key]);
  }
  for (const key of ['middle', 'upper', 'lower']) {
    assert.equal(sliced.boll[key].length, 5);
    assert.deepEqual(sliced.boll[key], full.boll[key].slice(-5));
    assert.notEqual(sliced.boll[key], full.boll[key]);
  }
  assert.ok(sliced.ma20[0] !== null, 'window head MA20 still carries warmup from full history');
  assert.ok(sliced.rsi14[0] !== null);
  assert.deepEqual(sliceIndicators(full, 9999), full);
  assert.equal(sliceIndicators(full, 9999).ma5.length, 65);
  assert.equal(sliceIndicators(full, 65).ma5.length, 65);
  const zero = sliceIndicators(full, 0);
  for (const key of ['ma5', 'ma20', 'ma60', 'volumeMa5', 'volumeMa20', 'rsi14']) assert.deepEqual(zero[key], []);
  assert.deepEqual(zero.macd, { dif: [], dea: [], histogram: [] });
  assert.deepEqual(zero.boll, { middle: [], upper: [], lower: [] });
  assert.equal(sliceIndicators(full, 1).ma5[0], full.ma5[64]);
  assert.throws(() => sliceIndicators(null, 5), TypeError);
  assert.throws(() => sliceIndicators(full, Infinity), TypeError);
});

test('indicators: 非法输入抛 QuantIndicatorError（code/index），NaN/Infinity 不进入结果', () => {
  assert.throws(() => calculateIndicators('not array'), (error) => error instanceof QuantIndicatorError && error.code === 'INVALID_CANDLES');
  assert.throws(() => calculateIndicators([null]), (error) => error instanceof QuantIndicatorError && error.code === 'INVALID_CANDLE' && error.index === 0);
  for (const badClose of [0, -1, NaN, Infinity, '10', null, undefined]) {
    assert.throws(
      () => calculateIndicators([{ close: badClose, volume: 100 }]),
      (error) => error instanceof QuantIndicatorError && error.code === 'INVALID_CANDLE' && error.index === 0,
    );
  }
  for (const badVolume of [-1, NaN, Infinity, '100', null, undefined]) {
    assert.throws(
      () => calculateIndicators([{ close: 10, volume: badVolume }]),
      (error) => error instanceof QuantIndicatorError && error.code === 'INVALID_CANDLE' && error.index === 0,
    );
  }
  assert.throws(
    () => calculateIndicators([{ close: 10, volume: 10 }, { close: 10, volume: 10 }, { close: NaN, volume: 10 }]),
    (error) => error instanceof QuantIndicatorError && error.index === 2,
  );
  assert.throws(() => detectSignals([{ close: 10, volume: 10 }]), (error) => error instanceof QuantIndicatorError && error.code === 'INVALID_CANDLE' && error.index === 0);
  // 合法边界：volume 可为 0；全部输出有限或 null。
  const out = calculateIndicators(candlesFromCloses(Array.from({ length: 320 }, (_, i) => 100 + i * 0.01), { volumes: new Array(320).fill(0) }));
  const json = JSON.parse(JSON.stringify(out));
  const walk = (value, keyPath) => {
    if (value === null) return;
    if (typeof value === 'number') {
      assert.ok(Number.isFinite(value), `${keyPath} must be finite`);
      return;
    }
    if (Array.isArray(value)) value.forEach((item, i) => walk(item, `${keyPath}[${i}]`));
    else if (typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, `${keyPath}.${k}`);
  };
  walk(json, 'indicators');
  assert.equal(out.volumeMa5[319], 0);
  assert.equal(detectSignals(candlesFromCloses(new Array(7).fill(10), { volumes: [0, 0, 0, 0, 0, 0, 0] })).length, 0);
});
