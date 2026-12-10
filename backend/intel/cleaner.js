/**
 * 场外情报（新闻 / 公告 / 研报）的纯函数清洗、时间归一化、跨源去重与评分。
 *
 * 该模块不发起网络请求，也不依赖数据库，便于离线单测与复用。
 */

import { createHash } from 'node:crypto';

import { analyzeSentiment, summarizeSentiment } from './sentiment.js';

const ENTITY_MAP = Object.freeze({
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  middot: '·',
});

const RULE_ORDER = Object.freeze([
  'strip_html',
  'decode_entities',
  'nfkc_whitespace',
  'remove_boilerplate',
  'trim_company_prefix',
  'normalize_time',
]);

const DATE_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:[.:](\d{1,3}))?)?(?:\s*(Z|[+-]\d{2}:?\d{2}))?$/;
const BEIJING_OFFSET_MINUTES = 8 * 60;
const HALF_LIFE_HOURS = 48;
const SOURCE_WEIGHTS = Object.freeze({
  announcement: 1,
  report: 0.92,
  news: 0.85,
  flash: 0.88,
  social: 0.82,
});

function orderedRules(rules) {
  const set = new Set(rules);
  return RULE_ORDER.filter((rule) => set.has(rule));
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function decodeEntities(text) {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, body) => {
    if (body[0] === '#') {
      const hex = body[1] && body[1].toLowerCase() === 'x';
      const code = Number.parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10);
      if (Number.isInteger(code) && code > 0 && code <= 0x10ffff) {
        return String.fromCodePoint(code);
      }
      return match;
    }
    const key = body.toLowerCase();
    return Object.prototype.hasOwnProperty.call(ENTITY_MAP, key) ? ENTITY_MAP[key] : match;
  });
}

/**
 * 清洗一段标题或摘要文本。
 * @param {unknown} raw
 * @param {{stockName?: string, stripCompanyPrefix?: boolean}} [options]
 * @returns {{cleaned: string, rulesApplied: string[]}}
 */
export function cleanText(raw, options = {}) {
  let text = raw === null || raw === undefined ? '' : String(raw);
  const rules = [];

  if (/<[^>]*>/.test(text)) {
    text = text.replace(/<[^>]*>/g, '');
    if (text !== String(raw)) rules.push('strip_html');
  }

  if (/&(?:#x?[0-9a-fA-F]+|[a-zA-Z]+);/.test(text)) {
    const decoded = decodeEntities(text);
    if (decoded !== text) {
      text = decoded;
      rules.push('decode_entities');
    }
  }

  const beforeWhitespace = text;
  text = text
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF\u2060]/g, '')
    .replace(/[\s\u3000]+/g, ' ')
    .trim();
  if (text !== beforeWhitespace) rules.push('nfkc_whitespace');

  const beforeBoilerplate = text;
  text = text
    .replace(/^原标题\s*[:：]\s*/, '')
    .replace(/\s*责任编辑\s*[:：][\s\S]*$/, '')
    .replace(/\s*更多\s*>>\s*$/, '')
    .replace(/[（(]\s*完\s*[）)]\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text !== beforeBoilerplate) rules.push('remove_boilerplate');

  if (options.stripCompanyPrefix !== false && text) {
    const beforePrefix = text;
    const stockName = typeof options.stockName === 'string' ? options.stockName.trim() : '';
    if (stockName) {
      const escaped = escapeRegExp(stockName);
      const repeated = new RegExp(`^${escaped}\\s*[:：]\\s*${escaped}`);
      if (repeated.test(text)) {
        text = text.replace(new RegExp(`^${escaped}\\s*[:：]\\s*`), '').trimStart();
      }
    }
    if (text === beforePrefix) {
      const repeatedName = /^([\u4e00-\u9fa5A-Za-z0-9（）()·]{2,20})[:：]\1/.exec(text);
      if (repeatedName) {
        text = text.slice(repeatedName[1].length + 1).trimStart();
      }
    }
    if (text !== beforePrefix) rules.push('trim_company_prefix');
  }

  return { cleaned: text, rulesApplied: orderedRules(rules) };
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function isValidDateParts(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1) return false;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= daysInMonth;
}

function formatBeijing(epochMs) {
  const date = new Date(epochMs + BEIJING_OFFSET_MINUTES * 60 * 1000);
  if (!Number.isFinite(date.getTime())) return null;
  return [
    `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`,
    `T${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}:${pad2(date.getUTCSeconds())}+08:00`,
  ].join('');
}

/**
 * 把常见时间格式归一化为带 +08:00 的 ISO 8601。
 * @param {unknown} raw
 * @returns {{iso: string|null, rulesApplied: string[]}}
 */
export function normalizeTimestamp(raw) {
  if (raw === null || raw === undefined || raw === '') {
    return { iso: null, rulesApplied: [] };
  }

  if (raw instanceof Date) {
    if (!Number.isFinite(raw.getTime())) return { iso: null, rulesApplied: [] };
    const iso = formatBeijing(raw.getTime());
    return { iso, rulesApplied: iso ? ['normalize_time'] : [] };
  }

  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return { iso: null, rulesApplied: [] };
    const epochMs = Math.abs(raw) < 1e11 ? raw * 1000 : raw;
    const iso = formatBeijing(epochMs);
    return { iso, rulesApplied: iso ? ['normalize_time'] : [] };
  }

  const text = String(raw).trim();
  if (text === '') return { iso: null, rulesApplied: [] };

  if (/^\d{10}$/.test(text) || /^\d{13}$/.test(text)) {
    const milliseconds = text.length === 10 ? Number(text) * 1000 : Number(text);
    const iso = formatBeijing(milliseconds);
    return { iso, rulesApplied: iso ? ['normalize_time'] : [] };
  }

  const match = DATE_TIME_PATTERN.exec(text);
  if (!match) return { iso: null, rulesApplied: [] };

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = match[4] === undefined ? 0 : Number(match[4]);
  const minute = match[5] === undefined ? 0 : Number(match[5]);
  const second = match[6] === undefined ? 0 : Number(match[6]);
  const zone = match[8] || null;

  if (!isValidDateParts(year, month, day)) return { iso: null, rulesApplied: [] };
  if (hour > 23 || minute > 59 || second > 59) return { iso: null, rulesApplied: [] };

  let offsetMinutes = BEIJING_OFFSET_MINUTES;
  if (zone === 'Z') {
    offsetMinutes = 0;
  } else if (zone) {
    const zoneMatch = /^([+-])(\d{2}):?(\d{2})$/.exec(zone);
    if (!zoneMatch) return { iso: null, rulesApplied: [] };
    const sign = zoneMatch[1] === '-' ? -1 : 1;
    offsetMinutes = sign * (Number(zoneMatch[2]) * 60 + Number(zoneMatch[3]));
  }

  const epochMs = Date.UTC(year, month - 1, day, hour, minute, second) - offsetMinutes * 60 * 1000;
  const iso = formatBeijing(epochMs);
  if (!iso) return { iso: null, rulesApplied: [] };
  return { iso, rulesApplied: text === iso ? [] : ['normalize_time'] };
}

function normalizeForMatch(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, ' ')
    .trim();
}

function normalizeTitleForKey(value) {
  const { cleaned } = cleanText(value ?? '', { stripCompanyPrefix: true });
  return cleaned
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[，。！？；：、·"'“”‘’（）()《》〈〉【】\[\]{}<>…—–\-_\/\\|,.;:!?@#$%^&*+=~\x60]/g, '');
}

function dateKeyOf(value) {
  if (value === null || value === undefined || value === '') return 'UNDATED';
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const normalized = normalizeTimestamp(value);
  return normalized.iso ? normalized.iso.slice(0, 10) : 'UNDATED';
}

/**
 * 去重键：SHA-256(symbolOrMarket | YYYY-MM-DD | normalizedTitle) 的前 24 位。
 * @param {object} item
 * @returns {string}
 */
export function computeDedupeKey(value = {}) {
  const item = value && typeof value === 'object' ? value : {};
  const symbol = typeof item.symbol === 'string' && /^\d{6}$/.test(item.symbol) ? item.symbol : 'MARKET';
  const date = dateKeyOf(item.publishedAt ?? item.rawPublishedAt);
  const title = normalizeTitleForKey(item.title ?? item.rawTitle ?? '');
  return createHash('sha256')
    .update(`${symbol}|${date}|${title}`, 'utf8')
    .digest('hex')
    .slice(0, 24);
}

function isEmpty(value) {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
}

function completeness(item) {
  const title = typeof item.title === 'string' ? item.title : item.rawTitle;
  const summary = typeof item.summary === 'string' ? item.summary : item.rawSummary;
  return (
    (typeof title === 'string' ? title.length : 0) +
    (typeof summary === 'string' ? summary.length : 0) +
    (isEmpty(item.author) ? 0 : 8) +
    (isEmpty(item.rating) ? 0 : 8) +
    (isEmpty(item.url) ? 0 : 4) +
    (isEmpty(item.stockName) ? 0 : 4)
  );
}

function compareCompleteness(a, b) {
  const diff = completeness(b) - completeness(a);
  if (diff !== 0) return diff;
  const sourceDiff = String(a.source ?? '').localeCompare(String(b.source ?? ''));
  if (sourceDiff !== 0) return sourceDiff;
  return String(a.externalId ?? '').localeCompare(String(b.externalId ?? ''));
}

function sourceList(item) {
  const values = [item.source, ...(Array.isArray(item.mergedSources) ? item.mergedSources : [])];
  return values.filter((value) => typeof value === 'string' && value !== '');
}

const MERGE_FIELDS = Object.freeze(['stockName', 'symbol', 'url', 'mediaName', 'author', 'rating']);

/**
 * 跨源去重：同键条目只保留信息最完整的一条，并合并 mergedSources。
 * @param {object[]} items
 * @returns {{items: object[], rawCount: number, cleanedCount: number, dedupedCount: number}}
 */
export function deduplicateItems(items) {
  const list = Array.isArray(items) ? items : [];
  const groups = new Map();
  for (const item of list) {
    const key = computeDedupeKey(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  const unique = [];
  let dedupedCount = 0;
  for (const group of groups.values()) {
    if (group.length === 1) {
      const item = group[0];
      unique.push({ ...item, mergedSources: [...new Set(sourceList(item))].sort() });
      continue;
    }

    dedupedCount += group.length - 1;
    const sorted = [...group].sort(compareCompleteness);
    const primary = sorted[0];
    const mergedSources = [...new Set(group.flatMap(sourceList))].sort();
    const cleaningRules = orderedRules(group.flatMap((item) => (Array.isArray(item.cleaningRules) ? item.cleaningRules : [])));
    const merged = { ...primary, mergedSources };

    for (const field of MERGE_FIELDS) {
      if (!isEmpty(merged[field])) continue;
      const donor = sorted.slice(1).find((item) => !isEmpty(item[field]));
      if (donor) merged[field] = donor[field];
    }
    if (cleaningRules.length > 0) merged.cleaningRules = cleaningRules;
    unique.push(merged);
  }

  unique.sort((a, b) => {
    const aTime = Date.parse(a.publishedAt ?? '');
    const bTime = Date.parse(b.publishedAt ?? '');
    if (Number.isFinite(aTime) && Number.isFinite(bTime) && aTime !== bTime) return bTime - aTime;
    if (Number.isFinite(aTime) !== Number.isFinite(bTime)) return Number.isFinite(aTime) ? -1 : 1;
    return computeDedupeKey(a).localeCompare(computeDedupeKey(b));
  });

  const cleanedCount = list.filter((item) => {
    const title = typeof item.title === 'string' ? item.title : item.rawTitle;
    return typeof title === 'string' && title.trim() !== '';
  }).length;

  return { items: unique, rawCount: list.length, cleanedCount, dedupedCount };
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * 计算相关度与热度，返回带分数的新数组（不修改入参）。
 * @param {object[]} items
 * @param {{query?: string, symbol?: string|null, stockName?: string|null, nowMs?: number}} [options]
 */
export function scoreItems(items, options = {}) {
  const list = Array.isArray(items) ? items : [];
  const nowMs = Number.isFinite(options.nowMs) ? Number(options.nowMs) : Date.now();
  const query = normalizeForMatch(options.query);
  const symbol = /^\d{6}$/.test(String(options.symbol ?? '')) ? String(options.symbol) : '';
  const stockName = normalizeForMatch(options.stockName);
  const tokens =
    query && query !== symbol
      ? [...new Set(query.split(/[\s,，、;；\/|]+/).filter((token) => token.length >= 2 && token !== query))]
      : [];

  return list.map((item) => {
    const title = normalizeForMatch(item.title);
    const summary = normalizeForMatch(item.summary);
    let relevance = 0;

    if (symbol && item.symbol === symbol) relevance += 45;
    if (stockName && normalizeForMatch(item.stockName) === stockName) relevance += 10;
    if (stockName && (title.includes(stockName) || summary.includes(stockName))) relevance += 25;

    if (query) {
      if (query === symbol) {
        if (title.includes(symbol) || summary.includes(symbol)) relevance += 5;
      } else {
        if (title.includes(query)) relevance += 30;
        else if (summary.includes(query)) relevance += 15;
        let titleTokenScore = 0;
        let summaryTokenScore = 0;
        for (const token of tokens) {
          if (title.includes(token)) titleTokenScore += 8;
          else if (summary.includes(token)) summaryTokenScore += 3;
        }
        relevance += Math.min(24, titleTokenScore) + Math.min(9, summaryTokenScore);
      }
    }

    relevance = clamp(Math.round(relevance), 0, 100);

    const weight = SOURCE_WEIGHTS[item.category] ?? SOURCE_WEIGHTS.news;
    const publishedAt = Date.parse(item.publishedAt ?? '');
    const ageHours = Number.isFinite(publishedAt) ? Math.max(0, (nowMs - publishedAt) / 3_600_000) : null;
    const decay = ageHours === null ? 0 : Math.pow(0.5, ageHours / HALF_LIFE_HOURS);
    const crossSourceBonus = Array.isArray(item.mergedSources) && item.mergedSources.length > 1 ? 12 : 0;
    const heat = clamp(Math.round((55 + 45 * decay) * weight + crossSourceBonus), 0, 100);

    return { ...item, relevanceScore: relevance, heatScore: heat };
  });
}

/**
 * 清洗单条 provider 原始条目。
 * @param {object} raw
 * @param {{stockName?: string|null, symbol?: string|null}} [defaults]
 */
function splitFlashTitle(rawTitle) {
  const text = String(rawTitle ?? '').trim();
  const match = /^【([^】]{1,120})】\s*([\s\S]*)$/.exec(text);
  if (!match) return { title: text, summary: '' };
  return { title: match[1].trim(), summary: match[2].trim() };
}

export function cleanIntelItem(input = {}, defaults = {}) {
  const raw = input && typeof input === 'object' ? input : {};
  const stockName = raw.stockName ?? defaults.stockName ?? null;
  let titleSource = raw.rawTitle ?? '';
  let summarySource = raw.rawSummary ?? '';
  if (raw.category === 'flash') {
    const parts = splitFlashTitle(titleSource);
    titleSource = parts.title;
    if (parts.summary && String(summarySource).trim() === '') summarySource = parts.summary;
  }
  const title = cleanText(titleSource, { stockName, stripCompanyPrefix: true });
  const summary = cleanText(summarySource, { stockName, stripCompanyPrefix: false });
  const time = normalizeTimestamp(raw.rawPublishedAt);
  const cleaningRules = orderedRules([...title.rulesApplied, ...summary.rulesApplied, ...time.rulesApplied]);

  return {
    externalId: raw.externalId ?? null,
    source: raw.source ?? null,
    sourceName: raw.sourceName ?? null,
    category: raw.category ?? null,
    symbol: raw.symbol ?? defaults.symbol ?? null,
    stockName,
    title: title.cleaned,
    rawTitle: raw.rawTitle ?? '',
    summary: summary.cleaned,
    rawSummary: raw.rawSummary ?? '',
    publishedAt: time.iso,
    rawPublishedAt: raw.rawPublishedAt ?? null,
    url: raw.url ?? null,
    mediaName: raw.mediaName ?? null,
    author: raw.author ?? null,
    rating: raw.rating ?? null,
    cleaningRules,
    mergedSources: typeof raw.source === 'string' && raw.source !== '' ? [raw.source] : [],
    extra: raw.extra ?? null,
  };
}

/**
 * 清洗 → 去重 → 打分的便捷流程。
 * @param {object[]} rawItems
 * @param {{query?: string, symbol?: string|null, stockName?: string|null, nowMs?: number, limit?: number}} [options]
 */
export function cleanAndProcessItems(rawItems, options = {}) {
  const list = Array.isArray(rawItems) ? rawItems : [];
  const cleaned = list.map((item) => cleanIntelItem(item, options));
  const usable = cleaned.filter((item) => item.title !== '');
  const deduped = deduplicateItems(usable);
  const scored = scoreItems(deduped.items, options);
  const limit = Number.isFinite(options.limit) && options.limit > 0 ? Math.floor(options.limit) : null;
  const selected = limit === null ? scored : scored.slice(0, limit);
  const items = selected.map((item) => ({
    ...item,
    sentiment: analyzeSentiment(item, options),
  }));

  const byCategory = {};
  for (const item of items) {
    const category = item.category ?? 'unknown';
    byCategory[category] = (byCategory[category] ?? 0) + 1;
  }

  return {
    items,
    stats: {
      rawCount: list.length,
      cleanedCount: usable.length,
      dedupedCount: deduped.dedupedCount,
      byCategory,
    },
  };
}

export default {
  cleanText,
  normalizeTimestamp,
  computeDedupeKey,
  deduplicateItems,
  scoreItems,
  cleanIntelItem,
  cleanAndProcessItems,
  analyzeSentiment,
  summarizeSentiment,
};

export { analyzeSentiment, summarizeSentiment };
