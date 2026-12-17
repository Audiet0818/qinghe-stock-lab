/**
 * 量化技术指标（纯函数，零依赖）
 *
 * 契约（QUANT-SPEC）：
 *   - calculateIndicators(candles) 输入完整升序 candles（含 close / volume），输出与输入等长：
 *     ma5/ma20/ma60、volumeMa5/volumeMa20、macd{dif,dea,histogram}、rsi14、boll{middle,upper,lower}。
 *   - MACD = EMA(12,26,9)：EMA 首条用首收盘初始化，DEA 首条用首条 DIF 初始化，histogram = 2*(DIF-DEA)。
 *   - RSI14 = Wilder 平滑：前 14 项为 null，第 15 项（下标 14）用第 1..14 个涨跌，之后 Wilder 平滑。
 *   - BOLL = 20 日 SMA ± 2 倍总体标准差（除以 N）。
 *   - detectSignals(candles, {symbol})：放量（当前量 >= 前 5 日均量 1.8 倍，前 5 日不含当前）、
 *     涨跌停（主板 9.8%，创业板 300/301 为 19.8%，按相邻前复权收盘变化率）。
 *   - 不修改输入；所有输出为有限数字或 null，NaN/Infinity 不会进入结果。
 */

export const INDICATOR_PERIODS = Object.freeze({
  ma5: 5,
  ma20: 20,
  ma60: 60,
  volumeMa5: 5,
  volumeMa20: 20,
  macdFast: 12,
  macdSlow: 26,
  macdSignal: 9,
  rsi: 14,
  boll: 20,
  bollMultiplier: 2,
});

/** 涨跌停识别阈值（百分比）。主板 9.8%，创业板（300/301）19.8%。 */
export const LIMIT_THRESHOLDS = Object.freeze({ main: 9.8, chinext: 19.8 });

/** 放量阈值：当前成交量 >= 前 5 日均量 * 1.8。 */
export const VOLUME_SPIKE_RATIO = 1.8;

export const SIGNAL_LABELS = Object.freeze({
  volume_spike: '放量',
  limit_up: '涨停',
  limit_down: '跌停',
});

/** 指标入参非法时抛出：带稳定 code 与出错行号 index，便于 service 定位。 */
export class QuantIndicatorError extends Error {
  constructor(message, { code = 'INVALID_CANDLE', index = null, cause } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'QuantIndicatorError';
    this.code = code;
    this.index = index;
  }
}

const EPS = 1e-9;

function round6(value) {
  const rounded = Number(value.toFixed(6));
  return Object.is(rounded, -0) ? 0 : rounded;
}

function round4(value) {
  const rounded = Number(value.toFixed(4));
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** 有限数 -> 保留 6 位小数的数字；非有限数 -> null（NaN/Infinity 绝不进入输出）。 */
function finiteOrNull(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  return round6(value);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertCandles(candles, { requireDate = false } = {}) {
  if (!Array.isArray(candles)) {
    throw new QuantIndicatorError('candles 必须是数组', { code: 'INVALID_CANDLES' });
  }
  for (let i = 0; i < candles.length; i += 1) {
    const row = candles[i];
    if (!isRecord(row)) {
      throw new QuantIndicatorError(`第 ${i} 根 K 线不是对象`, { index: i });
    }
    if (requireDate && (typeof row.date !== 'string' || row.date.trim() === '')) {
      throw new QuantIndicatorError(`第 ${i} 根 K 线缺少有效日期 date`, { index: i });
    }
    if (typeof row.close !== 'number' || !Number.isFinite(row.close) || row.close <= 0) {
      throw new QuantIndicatorError(`第 ${i} 根 K 线 close 必须是有限正数`, { index: i });
    }
    if (typeof row.volume !== 'number' || !Number.isFinite(row.volume) || row.volume < 0) {
      throw new QuantIndicatorError(`第 ${i} 根 K 线 volume 必须是有限非负数`, { index: i });
    }
  }
}

/** 简单移动平均：前 period-1 项为 null。 */
function simpleMovingAverage(values, period) {
  const n = values.length;
  const out = new Array(n).fill(null);
  if (period <= 0 || n < period) {
    return out;
  }
  let sum = 0;
  for (let i = 0; i < period; i += 1) {
    sum += values[i];
  }
  out[period - 1] = finiteOrNull(sum / period);
  for (let i = period; i < n; i += 1) {
    sum += values[i] - values[i - period];
    out[i] = finiteOrNull(sum / period);
  }
  return out;
}

/** EMA：首条以首值初始化，之后 ema = ema + k * (x - ema)，k = 2/(period+1)。 */
function exponentialMovingAverage(values, period) {
  const n = values.length;
  if (n === 0) {
    return [];
  }
  const k = 2 / (period + 1);
  const out = new Array(n);
  let ema = values[0];
  out[0] = ema;
  for (let i = 1; i < n; i += 1) {
    ema += k * (values[i] - ema);
    out[i] = ema;
  }
  return out;
}

/** MACD(12,26,9)：首条以首收盘初始化，histogram = 2*(DIF-DEA)。 */
export function calculateMacd(closes, { fast = 12, slow = 26, signal: signalPeriod = 9 } = {}) {
  const n = closes.length;
  const dif = new Array(n).fill(null);
  const dea = new Array(n).fill(null);
  const histogram = new Array(n).fill(null);
  if (n === 0) {
    return { dif, dea, histogram };
  }
  const emaFast = exponentialMovingAverage(closes, fast);
  const emaSlow = exponentialMovingAverage(closes, slow);
  const rawDif = new Array(n);
  for (let i = 0; i < n; i += 1) {
    rawDif[i] = emaFast[i] - emaSlow[i];
  }
  const rawDea = exponentialMovingAverage(rawDif, signalPeriod);
  for (let i = 0; i < n; i += 1) {
    dif[i] = finiteOrNull(rawDif[i]);
    dea[i] = finiteOrNull(rawDea[i]);
    const hist = 2 * (rawDif[i] - rawDea[i]);
    histogram[i] = finiteOrNull(hist);
  }
  return { dif, dea, histogram };
}

function rsiFromAverages(avgGain, avgLoss) {
  if (!Number.isFinite(avgGain) || !Number.isFinite(avgLoss) || avgGain < 0 || avgLoss < 0) {
    return null;
  }
  if (avgGain === 0 && avgLoss === 0) {
    return 50;
  }
  if (avgLoss === 0) {
    return 100;
  }
  if (avgGain === 0) {
    return 0;
  }
  const rs = avgGain / avgLoss;
  return finiteOrNull(100 - 100 / (1 + rs));
}

/** Wilder RSI：前 period 项为 null；第 period+1 项（下标 period）用第 1..period 个涨跌。 */
export function calculateRsi(closes, period = 14) {
  const n = closes.length;
  const out = new Array(n).fill(null);
  if (period <= 0 || n <= period) {
    return out;
  }
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i += 1) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) {
      gainSum += diff;
    } else if (diff < 0) {
      lossSum -= diff;
    }
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = rsiFromAverages(avgGain, avgLoss);
  for (let i = period + 1; i < n; i += 1) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = rsiFromAverages(avgGain, avgLoss);
  }
  return out;
}

/** 布林带：20 日 SMA ± 2 倍总体标准差（除以 N）；不足 20 为 null。 */
export function calculateBoll(closes, { period = 20, multiplier = 2 } = {}) {
  const n = closes.length;
  const middle = new Array(n).fill(null);
  const upper = new Array(n).fill(null);
  const lower = new Array(n).fill(null);
  if (period <= 0 || n < period) {
    return { middle, upper, lower };
  }
  for (let i = period - 1; i < n; i += 1) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j += 1) {
      sum += closes[j];
    }
    const mean = sum / period;
    let squared = 0;
    for (let j = i - period + 1; j <= i; j += 1) {
      const diff = closes[j] - mean;
      squared += diff * diff;
    }
    const std = Math.sqrt(squared / period);
    middle[i] = finiteOrNull(mean);
    upper[i] = finiteOrNull(mean + multiplier * std);
    lower[i] = finiteOrNull(mean - multiplier * std);
  }
  return { middle, upper, lower };
}

/**
 * 计算全部技术指标。输入完整升序 candles（不要求一定 320 根）；输出各数组长度等于输入长度。
 * 不修改输入。空数组返回全部空数组。
 */
export function calculateIndicators(candles) {
  assertCandles(candles);
  const n = candles.length;
  const closes = new Array(n);
  const volumes = new Array(n);
  for (let i = 0; i < n; i += 1) {
    closes[i] = candles[i].close;
    volumes[i] = candles[i].volume;
  }
  return {
    ma5: simpleMovingAverage(closes, 5),
    ma20: simpleMovingAverage(closes, 20),
    ma60: simpleMovingAverage(closes, 60),
    volumeMa5: simpleMovingAverage(volumes, 5),
    volumeMa20: simpleMovingAverage(volumes, 20),
    macd: calculateMacd(closes),
    rsi14: calculateRsi(closes, 14),
    boll: calculateBoll(closes, { period: 20, multiplier: 2 }),
  };
}

/** 取股票代码末 6 位判断是否创业板（300/301）；无法识别按主板处理。 */
export function resolveLimitThreshold(symbol) {
  const raw = typeof symbol === 'string' ? symbol.trim() : '';
  const code = raw.length > 6 ? raw.slice(-6) : raw;
  return /^(?:300|301)/.test(code) ? LIMIT_THRESHOLDS.chinext : LIMIT_THRESHOLDS.main;
}

/**
 * 识别量价信号（按交易日升序输出）。参数 options 可传股票代码或 {symbol}，也兼容 candles 行自带 symbol。
 * - volume_spike：当前量 >= 前 5 日均量 * 1.8（前 5 日不含当前；均量为 0 时不触发，避免除零）。
 *   value = 量比（倍）；direction 按当日收盘相对前收的方向给 'up' | 'down'。
 * - limit_up / limit_down：相邻收盘变化率 >= 主板 9.8% 或创业板(300/301) 19.8%。
 *   value = 涨跌幅（%）；direction 为 'up' | 'down'。
 * 输出项：{ date, type, direction, value, label }。
 */
export function detectSignals(candles, options = {}) {
  assertCandles(candles, { requireDate: true });
  let symbol = typeof options === 'string' ? options : (isRecord(options) ? options.symbol : undefined);
  if (typeof symbol !== 'string' && candles.length > 0) {
    const first = candles.find((row) => isRecord(row) && typeof row.symbol === 'string');
    symbol = first?.symbol;
  }
  const threshold = resolveLimitThreshold(symbol);
  const signals = [];
  for (let i = 0; i < candles.length; i += 1) {
    const row = candles[i];
    const date = row.date;
    const close = row.close;
    const volume = row.volume;
    if (i >= 5) {
      let sum = 0;
      for (let j = i - 5; j < i; j += 1) {
        sum += candles[j].volume;
      }
      const average = sum / 5;
      if (average > 0 && volume >= average * VOLUME_SPIKE_RATIO - EPS) {
        const previousClose = candles[i - 1].close;
        signals.push({
          date,
          type: 'volume_spike',
          direction: close >= previousClose ? 'up' : 'down',
          value: round4(volume / average),
          label: SIGNAL_LABELS.volume_spike,
        });
      }
    }
    if (i >= 1) {
      const previousClose = candles[i - 1].close;
      const changePct = ((close - previousClose) / previousClose) * 100;
      if (changePct >= threshold - EPS) {
        signals.push({
          date,
          type: 'limit_up',
          direction: 'up',
          value: round4(changePct),
          label: SIGNAL_LABELS.limit_up,
        });
      } else if (changePct <= -(threshold - EPS)) {
        signals.push({
          date,
          type: 'limit_down',
          direction: 'down',
          value: round4(changePct),
          label: SIGNAL_LABELS.limit_down,
        });
      }
    }
  }
  return signals;
}

/** 语义别名：信号识别与 detectSignals 相同。 */
export const calculateSignals = detectSignals;

/**
 * 把完整指标对象统一切成最后 count 根（candles 同步 slice(-count)）。
 * 始终返回新数组，不修改原对象；count 超过长度时返回全部；count=0 返回空数组。
 */
export function sliceIndicators(indicators, count) {
  if (!isRecord(indicators)) {
    throw new TypeError('indicators 必须是对象');
  }
  const size = Array.isArray(indicators.ma5) ? indicators.ma5.length : 0;
  const requested = Number(count);
  if (!Number.isFinite(requested)) {
    throw new TypeError('count 必须是有限数字');
  }
  const take = Math.max(0, Math.min(Math.floor(requested), size));
  const start = size - take;
  const cut = (array) => (Array.isArray(array) ? array.slice(start) : []);
  const macd = isRecord(indicators.macd) ? indicators.macd : {};
  const boll = isRecord(indicators.boll) ? indicators.boll : {};
  return {
    ma5: cut(indicators.ma5),
    ma20: cut(indicators.ma20),
    ma60: cut(indicators.ma60),
    volumeMa5: cut(indicators.volumeMa5),
    volumeMa20: cut(indicators.volumeMa20),
    macd: { dif: cut(macd.dif), dea: cut(macd.dea), histogram: cut(macd.histogram) },
    rsi14: cut(indicators.rsi14),
    boll: { middle: cut(boll.middle), upper: cut(boll.upper), lower: cut(boll.lower) },
  };
}
