import { MODE_SOURCE } from './types';
import type { Mode } from './types';

const PLACEHOLDER = '—';

const priceFormatter = new Intl.NumberFormat('zh-CN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const countFormatter = new Intl.NumberFormat('zh-CN');

const currencyMeta: Record<string, { symbol: string; code: string }> = {
  CNY: { symbol: '¥', code: 'CNY' },
  USD: { symbol: '$', code: 'USD' },
  HKD: { symbol: 'HK$', code: 'HKD' },
};

export function currencyOf(currency: string) {
  return currencyMeta[currency] ?? { symbol: currency + ' ', code: currency };
}

/** 只接受有限数值；null / undefined / 非数字一律返回 null，交由展示层显示占位符。 */
export function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function formatNumber(value: unknown) {
  const parsed = toNumber(value);
  return parsed === null ? PLACEHOLDER : countFormatter.format(parsed);
}

export function formatPrice(value: unknown) {
  const parsed = toNumber(value);
  return parsed === null ? PLACEHOLDER : priceFormatter.format(parsed);
}

export function formatMoney(value: unknown, symbol: string) {
  const parsed = toNumber(value);
  return parsed === null ? PLACEHOLDER : symbol + priceFormatter.format(parsed);
}

export function formatSigned(value: unknown, digits = 2) {
  const parsed = toNumber(value);
  if (parsed === null) return PLACEHOLDER;
  const body = Math.abs(parsed).toFixed(digits);
  if (parsed > 0) return '+' + body;
  if (parsed < 0) return '−' + body;
  return body;
}

export function formatPercent(value: unknown, digits = 2) {
  const parsed = toNumber(value);
  if (parsed === null) return PLACEHOLDER;
  return `${formatSigned(parsed, digits)}%`;
}

export function formatCompact(value: unknown) {
  const parsed = toNumber(value);
  if (parsed === null) return PLACEHOLDER;
  const abs = Math.abs(parsed);
  const trim = (n: number) => n.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
  if (abs >= 1e12) return trim(parsed / 1e12) + '万亿';
  if (abs >= 1e8) return trim(parsed / 1e8) + '亿';
  if (abs >= 1e4) return trim(parsed / 1e4) + '万';
  return countFormatter.format(Math.round(parsed));
}

export function formatAsOf(iso?: string | null) {
  if (!iso) return '未标注';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '未标注';
  const fmt = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

export function formatClock(iso?: string | null) {
  if (!iso) return PLACEHOLDER;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return PLACEHOLDER;
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
}

export function formatDuration(value: unknown) {
  const parsed = toNumber(value);
  if (parsed === null || parsed < 0) return PLACEHOLDER;
  if (parsed < 1000) return Math.round(parsed) + ' 毫秒';
  if (parsed < 60000) return (parsed / 1000).toFixed(1) + ' 秒';
  return Math.round(parsed / 60000) + ' 分钟';
}

export function formatTtl(seconds: unknown) {
  const parsed = toNumber(seconds);
  if (parsed === null) return PLACEHOLDER;
  if (parsed % 3600 === 0) return parsed / 3600 + ' 小时';
  if (parsed % 60 === 0) return parsed / 60 + ' 分钟';
  return parsed + ' 秒';
}

/** 缓存命中率按 0..1 传入，展示为百分比。 */
export function formatHitRate(value: unknown) {
  const parsed = toNumber(value);
  if (parsed === null) return PLACEHOLDER;
  return (parsed * 100).toFixed(1) + '%';
}

export function formatDay(iso: string | undefined) {
  if (!iso) return PLACEHOLDER;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(date)
    .replaceAll('/', '-');
}

export function formatAxisDate(iso: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return iso;
  return `${Number(match[2])}月${Number(match[3])}日`;
}

export function formatSymbolTag(symbol: string) {
  return symbol.toUpperCase();
}

export function changeColor(value: unknown) {
  const parsed = toNumber(value);
  if (parsed !== null && parsed > 0) return '#C7485A';
  if (parsed !== null && parsed < 0) return '#2E8A62';
  return '#74847A';
}

export function changeBg(value: unknown) {
  const parsed = toNumber(value);
  if (parsed !== null && parsed > 0) return '#FBE9EC';
  if (parsed !== null && parsed < 0) return '#E5F3EB';
  return '#F1F4F0';
}

export function initialsOf(name: string | undefined | null) {
  const clean = (name ?? '').replace(/[\s\-]/g, '');
  return clean.slice(0, 1) || '青';
}

export function sourceLabel(dataSource: string | null | undefined, mode?: Mode) {
  if (dataSource === 'tencent') return '腾讯财经';
  if (dataSource === 'mock') return '演示样本';
  if (dataSource) return dataSource;
  return mode ? MODE_SOURCE[mode] : '数据来源';
}

export const CACHE_LABEL: Record<string, string> = {
  hit: '缓存命中',
  miss: '本次获取',
  stale: '缓存数据 · 上游待更新',
};
