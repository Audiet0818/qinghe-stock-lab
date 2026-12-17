import { ColorType, CrosshairMode, LineStyle, TickMarkType } from 'lightweight-charts';
import type { ChartOptions, DeepPartial, Time, UTCTimestamp } from 'lightweight-charts';
import { formatCompact, toNumber } from '../../format';
import { fontStack, qh } from '../../theme';
import type { Numeric } from '../../types';

/** 契约文案：数据点不足是正常状态，不是错误。 */
export const INSUFFICIENT_TEXT = '该周期尚无足够样本';

export type MaKey = 'ma5' | 'ma20' | 'ma60';

export const MA_KEYS: MaKey[] = ['ma5', 'ma20', 'ma60'];
export const MA_COLORS: Record<MaKey, string> = {
  ma5: qh.primary,
  ma20: qh.amber,
  ma60: '#8A5FA8',
};
export const BOLL_COLOR = qh.sage;
export const COMPARE_COLORS = { stock: qh.primary, index: '#8A5FA8', relative: qh.amber };
export const MACD_COLORS = {
  dif: qh.primary,
  dea: qh.amber,
  histogramUp: 'rgba(199, 72, 90, 0.58)',
  histogramDown: 'rgba(46, 138, 98, 0.58)',
};
export const VOLUME_COLORS = { up: 'rgba(199, 72, 90, 0.68)', down: 'rgba(46, 138, 98, 0.68)' };

/** 读取某一索引的有限数值；null / 非数字一律返回 null，绝不补 0。 */
export function numericAt(values: readonly Numeric[] | null | undefined, index: number): number | null {
  if (!values || index < 0 || index >= values.length) return null;
  return toNumber(values[index]);
}

/** 最新一根（数组末位）的指标值；末位为 null 就是样本不足，不回退旧值。 */
export function latestNumeric(values: readonly Numeric[] | null | undefined): number | null {
  if (!values || values.length === 0) return null;
  return toNumber(values[values.length - 1]);
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function formatIndicator(value: Numeric | undefined | null, digits = 2): string {
  const parsed = toNumber(value);
  if (parsed === null) return '—';
  return parsed.toFixed(digits);
}

/** 资金流带符号的紧凑金额（元）；null 显示占位符 —，不补 0。 */
export function formatFlowAmount(value: unknown): string {
  const parsed = toNumber(value);
  if (parsed === null) return '—';
  const body = formatCompact(Math.abs(parsed));
  if (parsed > 0) return '+' + body;
  if (parsed < 0) return '−' + body;
  return body;
}

export function formatVolume(value: unknown): string {
  return formatCompact(value);
}

export function formatRatio(value: unknown, digits = 2): string {
  const parsed = toNumber(value);
  if (parsed === null) return '—';
  return parsed.toFixed(digits);
}

/** 把业务日期统一为 YYYY-MM-DD：只做字符串切片，不经过 Date，不引入时区位移。 */
export function normalizeDateLabel(value: string | null | undefined): string {
  const raw = (value ?? '').trim();
  if (/^\d{8}$/.test(raw)) return raw.slice(0, 4) + '-' + raw.slice(4, 6) + '-' + raw.slice(6, 8);
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  return raw || '—';
}

export function shortDateLabel(value: string | null | undefined): string {
  const normalized = normalizeDateLabel(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(normalized) ? normalized.slice(5) : normalized;
}

/* ------------------------------------------------------------------ */
/* 图表时间：日K 用业务日字符串；分时把业务日期与 HH:mm 合成 UTC 时间戳，   */
/* 格式器只取 UTC 的时分，避免把浏览器本地时区位移带进交易时间。            */
/* ------------------------------------------------------------------ */

/** 把业务日与真实 HH:mm 合成为 UTC 秒级时间戳；09:30 永远是 09:30，不用数组索引当时钟。 */
export function intradayTimestamp(date: string, time: string): UTCTimestamp | null {
  const dateMatch = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec((date ?? '').trim());
  const clockMatch = /^(\d{1,2}):(\d{2})$/.exec((time ?? '').trim());
  if (!dateMatch || !clockMatch) return null;
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hours = Number(clockMatch[1]);
  const minutes = Number(clockMatch[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hours > 23 || minutes > 59) return null;
  return (Date.UTC(year, month - 1, day, hours, minutes, 0) / 1000) as UTCTimestamp;
}

interface TimeParts { year: number; month: number; day: number; hours: number; minutes: number }

function partsOf(time: Time | null | undefined): TimeParts | null {
  if (typeof time === 'string') {
    const date = /^(\d{4})-(\d{2})-(\d{2})/.exec(time);
    if (date) {
      const clock = /T(\d{2}):(\d{2})/.exec(time);
      return {
        year: Number(date[1]), month: Number(date[2]), day: Number(date[3]),
        hours: clock ? Number(clock[1]) : 0, minutes: clock ? Number(clock[2]) : 0,
      };
    }
    return null;
  }
  if (typeof time === 'number') {
    const date = new Date(time * 1000);
    if (Number.isNaN(date.getTime())) return null;
    return {
      year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(),
      hours: date.getUTCHours(), minutes: date.getUTCMinutes(),
    };
  }
  if (time && typeof time === 'object' && 'year' in time) {
    return { year: time.year, month: time.month, day: time.day, hours: 0, minutes: 0 };
  }
  return null;
}

const pad2 = (value: number) => String(value).padStart(2, '0');

/** 十字线/提示层使用的完整业务日标签。 */
export function dailyTimeLabel(time: Time): string {
  const parts = partsOf(time);
  if (!parts) return '';
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

/** 时间轴刻度：按刻度粒度给最短可读标签，避免窄屏重叠。 */
export function dailyTickLabel(time: Time, tickMarkType: TickMarkType): string | null {
  const parts = partsOf(time);
  if (!parts) return null;
  if (tickMarkType === TickMarkType.Year) return String(parts.year);
  if (tickMarkType === TickMarkType.Month) return `${parts.month}月`;
  return `${pad2(parts.month)}-${pad2(parts.day)}`;
}

/** 分时合成时间戳 → HH:mm（UTC 读取，不受浏览器时区影响）。 */
export function intradayTimeLabel(time: Time): string {
  if (typeof time === 'number') {
    const date = new Date(time * 1000);
    if (Number.isNaN(date.getTime())) return '';
    return `${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}`;
  }
  return typeof time === 'string' ? time : '';
}

export function intradayTickLabel(time: Time): string | null {
  return intradayTimeLabel(time) || null;
}

/* ------------------------------------------------------------------ */
/* Lightweight Charts 公共配置                                              */
/* ------------------------------------------------------------------ */

export interface ChartBaseInput {
  width: number;
  height: number;
  intraday?: boolean;
  timeLabel: (time: Time) => string;
  tickLabel: (time: Time, tickMarkType: TickMarkType) => string | null;
}

/** 所有图表共用的浅色底、轻网格、可滚轮/触摸缩放拖动与业务时间格式。 */
export function chartBaseOptions({ width, height, intraday = false, timeLabel, tickLabel }: ChartBaseInput): DeepPartial<ChartOptions> {
  return {
    width,
    height,
    autoSize: false,
    layout: {
      background: { type: ColorType.Solid, color: qh.surface },
      textColor: qh.muted,
      fontSize: 11,
      fontFamily: fontStack,
      attributionLogo: false,
      panes: { enableResize: false, separatorColor: qh.line, separatorHoverColor: qh.line },
    },
    grid: {
      vertLines: { color: 'rgba(231, 237, 227, 0.55)' },
      horzLines: { color: 'rgba(231, 237, 227, 0.55)' },
    },
    rightPriceScale: { borderColor: qh.line, scaleMargins: { top: 0.1, bottom: 0.1 } },
    leftPriceScale: { visible: false },
    timeScale: {
      borderColor: qh.line,
      rightOffset: 2,
      fixLeftEdge: true,
      fixRightEdge: true,
      timeVisible: intraday,
      secondsVisible: false,
      tickMarkFormatter: tickLabel,
    },
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: { color: qh.lineStrong, width: 1, style: LineStyle.Dashed, labelBackgroundColor: qh.ink },
      horzLine: { color: qh.lineStrong, width: 1, style: LineStyle.Dashed, labelBackgroundColor: qh.ink },
    },
    handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: true, axisDoubleClickReset: true },
    kineticScroll: { mouse: false, touch: true },
    localization: { locale: 'zh-CN', timeFormatter: timeLabel },
  };
}

/** 为指标平行数组生成可绘制的线数据：null/非有限值直接跳过，不用 0 顶替。 */
export function linePoints(dates: readonly string[], values: readonly Numeric[] | null | undefined): { time: string; value: number }[] {
  const points: { time: string; value: number }[] = [];
  if (!values) return points;
  const count = Math.min(dates.length, values.length);
  for (let i = 0; i < count; i += 1) {
    const value = numericAt(values, i);
    if (value !== null) points.push({ time: dates[i], value });
  }
  return points;
}

/** 柱状序列：按数值着色，null/非有限值跳过。 */
export function histogramPoints(dates: readonly string[], values: readonly Numeric[] | null | undefined, colorOf: (value: number) => string): { time: string; value: number; color: string }[] {
  const points: { time: string; value: number; color: string }[] = [];
  if (!values) return points;
  const count = Math.min(dates.length, values.length);
  for (let i = 0; i < count; i += 1) {
    const value = numericAt(values, i);
    if (value !== null) points.push({ time: dates[i], value, color: colorOf(value) });
  }
  return points;
}

/** tooltip 定位：宽屏跟随悬停左右避让，窄屏（<520px）固定在图表顶部内边距，避免遮住整根K线并保证不溢出。 */
export function tooltipStyleFor(x: number, width: number): { left?: number; right?: number; top: number; maxWidth: number | string } {
  if (width < 520) return { left: 8, right: 8, top: 8, maxWidth: 'none' };
  const gap = 16;
  const box = 228;
  if (x < width / 2) return { left: Math.max(8, Math.min(x + gap, Math.max(8, width - box))), top: 8, maxWidth: 220 };
  return { right: Math.max(8, Math.min(width - x + gap, Math.max(8, width - box))), top: 8, maxWidth: 220 };
}
