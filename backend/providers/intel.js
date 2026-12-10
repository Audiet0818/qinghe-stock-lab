/**
 * 场外情报七源采集器：东方财富新闻、巨潮公告、东方财富公告、东方财富研报，
 * 以及新浪财经 7x24、东方财富 7x24 快讯、东方财富股吧热议。
 *
 * 所有解析函数均为纯函数并单独导出，便于用离线 fixture 单测。
 */

import { findStock } from '../data/stocks.js';

const NEWS_ENDPOINT = 'https://search-api-web.eastmoney.com/search/jsonp';
const CNINFO_ENDPOINT = 'https://www.cninfo.com.cn/new/hisAnnouncement/query';
const CNINFO_STATIC_BASE = 'https://static.cninfo.com.cn/';
const CNINFO_STOCK_LIST = 'https://www.cninfo.com.cn/new/data/szse_stock.json';
const EM_ANN_ENDPOINT = 'https://np-anotice-stock.eastmoney.com/api/security/ann';
const EM_ANN_DETAIL_BASE = 'https://data.eastmoney.com/notices/detail';
const EM_REPORT_ENDPOINT = 'https://reportapi.eastmoney.com/report/list';
const EM_REPORT_PDF_BASE = 'https://pdf.dfcfw.com/pdf/H3_';
const SINA_FLASH_ENDPOINT = 'https://zhibo.sina.com.cn/api/zhibo/feed';
const SINA_FLASH_REFERER = 'https://finance.sina.com.cn/7x24/';
const EM_FLASH_ENDPOINT = 'https://np-weblist.eastmoney.com/comm/web/getFastNewsList';
const EM_FLASH_REFERER = 'https://kuaixun.eastmoney.com/';
const GUBA_ENDPOINT = 'https://guba.eastmoney.com/interface/GetData.aspx';
const GUBA_REFERER = 'https://guba.eastmoney.com/';
const GLOBAL_QUERIES = new Set(['global', '全球信号']);
const GLOBAL_THEME = '特朗普 美联储 关税 芯片';
const GLOBAL_SOURCE_ORDER = ['sina_flash', 'eastmoney_flash', 'eastmoney_guba', 'eastmoney_news'];

const DEFAULT_TIMEOUT_MS = 12_000;
const DEFAULT_RETRIES = 1;
const DEFAULT_COOLDOWN_MS = 5 * 60 * 1000;
const ORG_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const SYMBOL_PATTERN = /^\d{6}$/;

export const CORE_ORG_IDS = Object.freeze({
  '600519': 'gssh0600519',
  '000001': 'gssz0000001',
  '300750': 'GD165627',
  '600036': 'gssh0600036',
  '601318': 'gssh0601318',
  '000858': 'gssz0000858',
  '002594': 'gssz0002594',
  '600900': 'gssh0600900',
});

export const INTEL_SOURCES = Object.freeze([
  Object.freeze({
    id: 'eastmoney_news',
    name: '东方财富财经新闻',
    category: 'news',
    supportsKeyword: true,
    supportsSymbol: true,
    endpoint: NEWS_ENDPOINT,
  }),
  Object.freeze({
    id: 'cninfo_ann',
    name: '巨潮资讯公告',
    category: 'announcement',
    supportsKeyword: true,
    supportsSymbol: true,
    endpoint: CNINFO_ENDPOINT,
  }),
  Object.freeze({
    id: 'eastmoney_ann',
    name: '东方财富公告',
    category: 'announcement',
    supportsKeyword: false,
    supportsSymbol: true,
    endpoint: EM_ANN_ENDPOINT,
  }),
  Object.freeze({
    id: 'eastmoney_report',
    name: '东方财富研报',
    category: 'report',
    supportsKeyword: false,
    supportsSymbol: true,
    endpoint: EM_REPORT_ENDPOINT,
  }),
  Object.freeze({
    id: 'sina_flash',
    name: '新浪财经7×24',
    category: 'flash',
    supportsKeyword: true,
    supportsSymbol: true,
    endpoint: SINA_FLASH_ENDPOINT,
  }),
  Object.freeze({
    id: 'eastmoney_flash',
    name: '东方财富7×24快讯',
    category: 'flash',
    supportsKeyword: true,
    supportsSymbol: true,
    endpoint: EM_FLASH_ENDPOINT,
  }),
  Object.freeze({
    id: 'eastmoney_guba',
    name: '东方财富股吧热议',
    category: 'social',
    supportsKeyword: true,
    supportsSymbol: true,
    endpoint: GUBA_ENDPOINT,
  }),
]);

const SOURCE_BY_ID = new Map(INTEL_SOURCES.map((source) => [source.id, source]));

export class IntelProviderError extends Error {
  constructor(code, message, options = {}) {
    super(message);
    this.name = 'IntelProviderError';
    this.code = code;
    this.statusCode = options.statusCode ?? null;
    this.retryable = options.retryable ?? false;
  }
}

function badResponse(message) {
  return new IntelProviderError('INTEL_BAD_RESPONSE', message, { retryable: false });
}

function stripTags(value) {
  return String(value ?? '').replace(/<[^>]*>/g, '').trim();
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function formatUtcDate(epochMs) {
  const date = new Date(epochMs);
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/**
 * 解析东方财富新闻 JSONP。
 * @param {string} text
 * @param {{symbol?: string|null, stockName?: string|null, limit?: number}} [options]
 */
export function parseNewsJsonp(text, options = {}) {
  const limit = Number.isFinite(options.limit) ? Math.max(0, Math.floor(options.limit)) : Infinity;
  const trimmed = String(text ?? '').trim();
  const match = /^[\w$.]+\(([\s\S]*)\);?$/.exec(trimmed);
  if (!match) throw badResponse('新闻接口返回格式异常');
  let payload;
  try {
    payload = JSON.parse(match[1]);
  } catch {
    throw badResponse('新闻接口返回的 JSONP 无法解析');
  }
  if (payload && payload.code !== undefined && Number(payload.code) !== 0) {
    throw badResponse(`新闻接口返回错误码 ${payload.code}`);
  }
  const list = payload?.result?.cmsArticleWebOld;
  if (!Array.isArray(list)) throw badResponse('新闻接口缺少 cmsArticleWebOld 列表');
  const symbol = SYMBOL_PATTERN.test(String(options.symbol ?? '')) ? String(options.symbol) : null;
  const stockName = options.stockName ? String(options.stockName) : null;
  return list.slice(0, limit).map((item) => ({
    externalId: String(item.code ?? item.url ?? ''),
    source: 'eastmoney_news',
    sourceName: SOURCE_BY_ID.get('eastmoney_news').name,
    category: 'news',
    symbol,
    stockName: symbol ? stockName : null,
    rawTitle: String(item.title ?? ''),
    rawSummary: String(item.content ?? ''),
    rawPublishedAt: String(item.date ?? ''),
    url: item.url ? String(item.url) : null,
    mediaName: item.mediaName ? String(item.mediaName) : null,
    author: null,
    rating: null,
    extra: { articleCode: item.code ?? null },
  }));
}

/**
 * 解析巨潮公告响应。
 * @param {object} payload
 * @param {{limit?: number, requestedSymbol?: string|null}} [options]
 */
export function parseCninfoPayload(payload, options = {}) {
  const limit = Number.isFinite(options.limit) ? Math.max(0, Math.floor(options.limit)) : Infinity;
  const list = Array.isArray(payload?.announcements) ? payload.announcements : [];
  const requestedSymbol = SYMBOL_PATTERN.test(String(options.requestedSymbol ?? ''))
    ? String(options.requestedSymbol)
    : null;
  return list.slice(0, limit).map((item) => {
    const secCode = String(item.secCode ?? '').trim();
    const symbol = SYMBOL_PATTERN.test(secCode) ? secCode : requestedSymbol;
    const adjunct = String(item.adjunctUrl ?? '').trim();
    const url = adjunct
      ? /^https?:\/\//i.test(adjunct)
        ? adjunct
        : `${CNINFO_STATIC_BASE}${adjunct.replace(/^\/+/, '')}`
      : null;
    const externalId = String(item.announcementId ?? adjunct ?? '');
    return {
      externalId,
      source: 'cninfo_ann',
      sourceName: SOURCE_BY_ID.get('cninfo_ann').name,
      category: 'announcement',
      symbol,
      stockName: stripTags(item.tileSecName ?? item.secName ?? '') || null,
      rawTitle: String(item.announcementTitle ?? ''),
      rawSummary: String(item.announcementContent ?? ''),
      rawPublishedAt:
        item.announcementTime === null || item.announcementTime === undefined
          ? ''
          : String(item.announcementTime),
      url,
      mediaName: '巨潮资讯',
      author: null,
      rating: null,
      extra: {
        announcementId: item.announcementId ?? null,
        orgId: item.orgId ?? null,
        adjunctType: item.adjunctType ?? null,
      },
    };
  });
}

/**
 * 解析东方财富公告响应。
 * @param {object} payload
 * @param {{limit?: number, requestedSymbol?: string|null}} [options]
 */
export function parseEastmoneyAnnouncements(payload, options = {}) {
  const limit = Number.isFinite(options.limit) ? Math.max(0, Math.floor(options.limit)) : Infinity;
  const list = payload?.data?.list;
  if (!Array.isArray(list)) throw badResponse('东财公告接口缺少 data.list 列表');
  const requestedSymbol = SYMBOL_PATTERN.test(String(options.requestedSymbol ?? ''))
    ? String(options.requestedSymbol)
    : null;
  return list.slice(0, limit).map((item) => {
    const code = Array.isArray(item.codes) && item.codes.length > 0 ? item.codes[0] : null;
    const rawCode = String(code?.stock_code ?? '').trim();
    const symbol = SYMBOL_PATTERN.test(rawCode) ? rawCode : requestedSymbol;
    const artCode = String(item.art_code ?? '');
    const columns = Array.isArray(item.columns)
      ? item.columns.map((column) => column?.column_name).filter((name) => typeof name === 'string' && name.trim() !== '')
      : [];
    const displayTime = String(item.display_time ?? '');
    const noticeDate = String(item.notice_date ?? '');
    const url = symbol && artCode ? `${EM_ANN_DETAIL_BASE}/${symbol}/${artCode}.html` : null;
    return {
      externalId: artCode,
      source: 'eastmoney_ann',
      sourceName: SOURCE_BY_ID.get('eastmoney_ann').name,
      category: 'announcement',
      symbol,
      stockName: code?.short_name ? stripTags(code.short_name) : null,
      rawTitle: String(item.title ?? ''),
      rawSummary: columns.join('、'),
      rawPublishedAt: noticeDate || displayTime,
      url,
      mediaName: '东方财富',
      author: null,
      rating: null,
      extra: {
        artCode,
        displayTime: displayTime || null,
        noticeDate: noticeDate || null,
        columns,
      },
    };
  });
}

/**
 * 规范化研报作者：支持 "11000214820.蔡雪昱" 数组与 "蔡雪昱,张子健" 字符串。
 * @param {string[]|string|null|undefined} author
 * @param {string|null|undefined} researcher
 * @returns {string|null}
 */
export function formatAuthor(author, researcher) {
  const researcherText = typeof researcher === 'string' ? researcher.trim() : '';
  if (researcherText) {
    const names = researcherText
      .split(/[,，、;；]/)
      .map((name) => name.trim())
      .filter(Boolean);
    return names.length > 0 ? names.join('、') : null;
  }
  if (Array.isArray(author)) {
    const names = author
      .map((entry) => {
        if (typeof entry !== 'string') return '';
        const index = entry.indexOf('.');
        return (index >= 0 ? entry.slice(index + 1) : entry).trim();
      })
      .filter(Boolean);
    return names.length > 0 ? names.join('、') : null;
  }
  if (typeof author === 'string' && author.trim() !== '') return author.trim();
  return null;
}

/**
 * 去掉数字字符串的小数尾零。
 * @param {unknown} value
 * @returns {string|null}
 */
export function trimDecimal(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (text === '') return null;
  if (!/^-?\d+(?:\.\d+)?$/.test(text)) return text;
  if (!text.includes('.')) return text;
  return text.replace(/0+$/, '').replace(/\.$/, '');
}

/**
 * 解析东方财富研报响应。
 * @param {object} payload
 * @param {{limit?: number, requestedSymbol?: string|null}} [options]
 */
export function parseEastmoneyReports(payload, options = {}) {
  const limit = Number.isFinite(options.limit) ? Math.max(0, Math.floor(options.limit)) : Infinity;
  const list = payload?.data;
  if (!Array.isArray(list)) throw badResponse('东财研报接口缺少 data 列表');
  const requestedSymbol = SYMBOL_PATTERN.test(String(options.requestedSymbol ?? ''))
    ? String(options.requestedSymbol)
    : null;
  return list.slice(0, limit).map((item) => {
    const rawCode = String(item.stockCode ?? '').trim();
    const symbol = SYMBOL_PATTERN.test(rawCode) ? rawCode : requestedSymbol;
    const infoCode = String(item.infoCode ?? '');
    const rating = item.emRatingName ?? item.sRatingName ?? null;
    const eps = trimDecimal(item.predictThisYearEps);
    const pe = trimDecimal(item.predictThisYearPe);
    const summaryParts = [];
    if (item.orgSName) summaryParts.push(String(item.orgSName));
    if (rating) summaryParts.push(`评级 ${rating}`);
    if (eps) summaryParts.push(`预测EPS ${eps}`);
    if (pe) summaryParts.push(`预测PE ${pe}`);
    if (item.indvInduName) summaryParts.push(String(item.indvInduName));
    return {
      externalId: infoCode,
      source: 'eastmoney_report',
      sourceName: SOURCE_BY_ID.get('eastmoney_report').name,
      category: 'report',
      symbol,
      stockName: item.stockName ? String(item.stockName) : null,
      rawTitle: String(item.title ?? ''),
      rawSummary: summaryParts.join(' · '),
      rawPublishedAt: String(item.publishDate ?? ''),
      url: infoCode ? `${EM_REPORT_PDF_BASE}${infoCode}_1.pdf` : null,
      mediaName: '东方财富',
      author: formatAuthor(item.author, item.researcher),
      rating: rating ? String(rating) : null,
      extra: {
        infoCode,
        orgSName: item.orgSName ?? null,
        indvInduName: item.indvInduName ?? null,
        emRatingName: item.emRatingName ?? null,
        predictThisYearEps: eps,
        predictThisYearPe: pe,
        researcher: item.researcher ?? null,
      },
    };
  });
}

function normalizeStockCode(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const afterDot = raw.includes('.') ? raw.slice(raw.lastIndexOf('.') + 1) : raw;
  const digits = afterDot.replace(/\D+/g, '');
  const candidate = digits.length > 6 ? digits.slice(-6) : digits;
  return /^\d{6}$/.test(candidate) ? candidate : null;
}

function safeJson(text) {
  if (typeof text !== 'string' || text.trim() === '') return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function splitFlashText(raw) {
  const text = String(raw ?? '').trim();
  const match = /^【([^】]{1,120})】\s*([\s\S]*)$/.exec(text);
  if (match) return { title: match[1].trim(), summary: match[2].trim() };
  return { title: text, summary: '' };
}

function normalizeStockEntries(values) {
  if (!Array.isArray(values)) return [];
  const seen = new Set();
  const entries = [];
  for (const value of values) {
    const raw = typeof value === 'string'
      ? value
      : String(value?.symbol ?? value?.code ?? value?.qcode ?? '');
    const code = normalizeStockCode(raw);
    const name = typeof value === 'object' && value !== null
      ? String(value.name ?? value.key ?? value.short_name ?? '').trim() || null
      : null;
    const key = (code ?? '') + '|' + (name ?? '');
    if (!code && !name) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({ code, name, raw });
  }
  return entries;
}

/**
 * 解析新浪财经 7x24 电报。
 * @param {object} payload
 * @param {{limit?: number}} [options]
 */
export function parseSinaFlash(payload, options = {}) {
  const limit = Number.isFinite(options.limit) ? Math.max(0, Math.floor(options.limit)) : Infinity;
  const list = payload?.result?.data?.feed?.list;
  if (!Array.isArray(list)) throw badResponse('新浪快讯接口缺少 feed.list 列表');
  return list.slice(0, limit).map((item) => {
    const ext = safeJson(item.ext) ?? {};
    const parts = splitFlashText(item.rich_text);
    const tags = Array.isArray(item.tag)
      ? item.tag.map((tag) => String(tag?.name ?? '').trim()).filter(Boolean)
      : [];
    const stocks = normalizeStockEntries(ext.stocks);
    return {
      externalId: String(item.id ?? ''),
      source: 'sina_flash',
      sourceName: SOURCE_BY_ID.get('sina_flash').name,
      category: 'flash',
      symbol: null,
      stockName: null,
      rawTitle: parts.title,
      rawSummary: parts.summary,
      rawPublishedAt: String(item.create_time ?? ''),
      url: ext.docurl ? String(ext.docurl) : null,
      mediaName: '新浪财经',
      author: null,
      rating: null,
      extra: {
        stocks,
        tags,
        docid: ext.docid ?? null,
        commentId: item.commentid ?? null,
        liveId: item.id ?? null,
      },
    };
  });
}

/**
 * 解析东方财富 7x24 全球快讯。
 * @param {object} payload
 * @param {{limit?: number}} [options]
 */
export function parseEastmoneyFlash(payload, options = {}) {
  const limit = Number.isFinite(options.limit) ? Math.max(0, Math.floor(options.limit)) : Infinity;
  const list = payload?.data?.fastNewsList;
  if (!Array.isArray(list)) throw badResponse('东财快讯接口缺少 data.fastNewsList 列表');
  return list.slice(0, limit).map((item) => {
    const parts = splitFlashText(item.title);
    const summary = String(item.summary ?? '').trim() || parts.summary;
    const code = String(item.code ?? '');
    return {
      externalId: code,
      source: 'eastmoney_flash',
      sourceName: SOURCE_BY_ID.get('eastmoney_flash').name,
      category: 'flash',
      symbol: null,
      stockName: null,
      rawTitle: parts.title,
      rawSummary: summary,
      rawPublishedAt: String(item.showTime ?? ''),
      url: code ? `https://finance.eastmoney.com/a/${code}.html` : null,
      mediaName: '东方财富',
      author: null,
      rating: null,
      extra: {
        stockList: normalizeStockEntries(item.stockList),
        pinglunNum: item.pinglun_Num ?? null,
        realSort: item.realSort ?? null,
      },
    };
  });
}

/**
 * 解析东方财富股吧热议话题。
 * @param {object} payload
 * @param {{limit?: number}} [options]
 */
export function parseEastmoneyGuba(payload, options = {}) {
  const limit = Number.isFinite(options.limit) ? Math.max(0, Math.floor(options.limit)) : Infinity;
  const list = payload?.re;
  if (!Array.isArray(list)) throw badResponse('东财股吧接口缺少 re 列表');
  return list.slice(0, limit).map((item) => {
    const htid = item.htid;
    const voteTitle = item.voteInfo?.title ? String(item.voteInfo.title).trim() : '';
    const summary = [String(item.desc ?? '').trim(), voteTitle ? `投票：${voteTitle}` : '']
      .filter(Boolean)
      .join(' ');
    const stocks = normalizeStockEntries([
      ...(Array.isArray(item.stock_list) ? item.stock_list : []),
      ...(Array.isArray(item.StockListNew) ? item.StockListNew : []),
    ]);
    return {
      externalId: String(htid ?? ''),
      source: 'eastmoney_guba',
      sourceName: SOURCE_BY_ID.get('eastmoney_guba').name,
      category: 'social',
      symbol: null,
      stockName: null,
      rawTitle: String(item.nickname ?? ''),
      rawSummary: summary,
      rawPublishedAt: String(item.createTime ?? item.lastPostTime ?? item.updateTime ?? ''),
      url: htid ? `https://guba.eastmoney.com/topic,newtopic,${htid}.html` : null,
      mediaName: '东方财富股吧',
      author: null,
      rating: null,
      extra: {
        htid: htid ?? null,
        postNumber: item.postNumber ?? null,
        clickNumber: item.clickNumber ?? null,
        voteInfo: item.voteInfo ?? null,
        stockList: stocks,
        introduction: item.introduction ?? null,
      },
    };
  });
}

function itemText(item) {
  return String(item?.rawTitle ?? '') + ' ' + String(item?.rawSummary ?? '') + ' ' + String(item?.title ?? '');
}

function itemStockCodes(item) {
  const values = [
    ...(Array.isArray(item?.extra?.stocks) ? item.extra.stocks : []),
    ...(Array.isArray(item?.extra?.stockList) ? item.extra.stockList : []),
  ];
  const codes = values
    .map((entry) => normalizeStockCode(entry?.code ?? entry?.qcode ?? entry?.symbol ?? entry))
    .filter(Boolean);
  return [...new Set(codes)];
}

function matchesSymbol(item, symbol, stockName, sector) {
  const text = itemText(item);
  const codes = itemStockCodes(item);
  if (codes.includes(symbol)) return true;
  if (stockName && text.includes(stockName)) return true;
  if (sector && text.includes(sector)) return true;
  return text.includes(symbol);
}

function keywordTokens(query) {
  const raw = String(query ?? '').trim();
  if (!raw) return [];
  const tokens = raw.split(/[\s,，、;；/|]+/).map((token) => token.trim()).filter(Boolean);
  return tokens.length > 0 ? tokens : [raw];
}

function filterNewSourceItems(items, { symbol, stockName, sector, query } = {}) {
  if (!Array.isArray(items) || items.length === 0) return [];
  if (symbol) {
    return items
      .filter((item) => matchesSymbol(item, symbol, stockName, sector))
      .map((item) => ({ ...item, symbol, stockName: stockName ?? item.stockName ?? null }));
  }
  if (query) {
    const tokens = keywordTokens(query);
    return items.filter((item) => {
      const text = itemText(item).toLowerCase();
      return tokens.some((token) => text.includes(token.toLowerCase()));
    });
  }
  return items;
}

function parseJson(text, label) {
  try {
    return JSON.parse(text);
  } catch {
    throw badResponse(`${label}返回的 JSON 无法解析`);
  }
}

/**
 * 创建情报采集器。
 * @param {{fetch?: Function, timeoutMs?: number, retries?: number, now?: () => number, cooldownMs?: number}} [options]
 */
export function createIntelProvider(options = {}) {
  const fetchImpl = options.fetch === undefined ? globalThis.fetch : options.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new IntelProviderError('INTEL_FETCH_MISSING', '缺少可用的 fetch 实现');
  }
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS;
  const retries = Number.isInteger(options.retries) && options.retries >= 0 ? options.retries : DEFAULT_RETRIES;
  const nowFn = typeof options.now === 'function' ? options.now : () => Date.now();
  const cooldownMs =
    Number.isFinite(options.cooldownMs) && options.cooldownMs >= 0 ? Number(options.cooldownMs) : DEFAULT_COOLDOWN_MS;
  const cooldowns = new Map();
  let orgCache = null;

  async function request(url, { method = 'GET', body, headers, signal } = {}) {
    let lastError = null;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      if (signal?.aborted) {
        throw new IntelProviderError('INTEL_ABORTED', '请求已取消', { retryable: false });
      }
      const controller = new AbortController();
      let timedOut = false;
      const abortFromCaller = () => controller.abort(signal?.reason);
      if (signal) signal.addEventListener('abort', abortFromCaller, { once: true });
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);

      try {
        const response = await fetchImpl(url, {
          method,
          body,
          headers,
          signal: controller.signal,
        });
        const statusCode = response.status;
        if (!response.ok) {
          const retryable = !(statusCode === 403 || statusCode === 567) && (statusCode >= 500 || statusCode === 429);
          throw new IntelProviderError('INTEL_HTTP_ERROR', `上游返回 HTTP ${statusCode}`, {
            statusCode,
            retryable,
          });
        }
        const text = await response.text();
        return { text, statusCode };
      } catch (error) {
        let wrapped;
        if (signal?.aborted) {
          wrapped = new IntelProviderError('INTEL_ABORTED', '请求已取消', { retryable: false });
        } else if (error instanceof IntelProviderError) {
          wrapped = error;
        } else if (timedOut) {
          wrapped = new IntelProviderError('INTEL_TIMEOUT', `上游请求超时（${timeoutMs}ms）`, { retryable: true });
        } else {
          wrapped = new IntelProviderError('INTEL_NETWORK_ERROR', `上游请求失败：${error?.message ?? error}`, {
            retryable: true,
          });
        }
        lastError = wrapped;
        if (!wrapped.retryable || attempt >= retries) throw wrapped;
      } finally {
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', abortFromCaller);
      }
    }
    throw lastError ?? new IntelProviderError('INTEL_NETWORK_ERROR', '上游请求失败');
  }

  async function resolveOrgId(symbol, signal) {
    if (Object.prototype.hasOwnProperty.call(CORE_ORG_IDS, symbol)) return CORE_ORG_IDS[symbol];
    const stamp = nowFn();
    if (!orgCache || stamp - orgCache.at >= ORG_CACHE_TTL_MS) {
      const { text } = await request(CNINFO_STOCK_LIST, { signal });
      const payload = parseJson(text, '巨潮代码表');
      const list = payload?.stockList;
      if (!Array.isArray(list)) throw badResponse('巨潮代码表缺少 stockList');
      const map = new Map();
      for (const row of list) {
        const code = String(row?.code ?? '').trim();
        const orgId = String(row?.orgId ?? '').trim();
        if (SYMBOL_PATTERN.test(code) && orgId) map.set(code, orgId);
      }
      orgCache = { at: stamp, map };
    }
    return orgCache.map.get(symbol) ?? null;
  }

  async function fetchNews({ keyword, symbol, stockName, limit, signal }) {
    const param = {
      uid: '',
      keyword,
      type: ['cmsArticleWebOld'],
      client: 'web',
      clientType: 'web',
      clientVersion: 'curr',
      param: {
        cmsArticleWebOld: {
          searchScope: 'default',
          sort: 'default',
          pageIndex: 1,
          pageSize: limit,
          preTag: '<em>',
          postTag: '</em>',
        },
      },
    };
    const url = `${NEWS_ENDPOINT}?cb=cb&param=${encodeURIComponent(JSON.stringify(param))}`;
    const { text, statusCode } = await request(url, { signal });
    return { items: parseNewsJsonp(text, { symbol, stockName, limit }), statusCode };
  }

  async function fetchCninfo({ symbol, keyword, limit, signal }) {
    let stock = '';
    if (symbol) {
      const orgId = await resolveOrgId(symbol, signal);
      if (!orgId) throw new IntelProviderError('INTEL_ORG_UNKNOWN', `未找到股票 ${symbol} 的巨潮 orgId`);
      stock = `${symbol},${orgId}`;
    }
    const body = new URLSearchParams({
      stock,
      tabName: 'fulltext',
      pageSize: String(limit),
      pageNum: '1',
      column: 'szse',
      category: '',
      trade: '',
      seDate: '',
      searchkey: symbol ? '' : keyword,
      secid: '',
      sortName: '',
      sortType: '',
      isHLtitle: 'true',
    }).toString();
    const { text, statusCode } = await request(CNINFO_ENDPOINT, {
      method: 'POST',
      body,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        Accept: 'application/json, text/javascript, */*; q=0.01',
        Referer: 'https://www.cninfo.com.cn/',
      },
      signal,
    });
    return {
      items: parseCninfoPayload(parseJson(text, '巨潮公告'), { limit, requestedSymbol: symbol }),
      statusCode,
    };
  }

  async function fetchEastmoneyAnnouncements({ symbol, limit, signal }) {
    const params = new URLSearchParams({
      sr: '-1',
      page_size: String(limit),
      page_index: '1',
      ann_type: 'A',
      client_source: 'web',
      stock_list: symbol,
      f_node: '0',
      s_node: '0',
    });
    const { text, statusCode } = await request(`${EM_ANN_ENDPOINT}?${params.toString()}`, { signal });
    return {
      items: parseEastmoneyAnnouncements(parseJson(text, '东财公告'), { limit, requestedSymbol: symbol }),
      statusCode,
    };
  }

  async function fetchEastmoneyReports({ symbol, limit, signal }) {
    const endDate = formatUtcDate(nowFn());
    const beginDate = formatUtcDate(nowFn() - 365 * 24 * 60 * 60 * 1000);
    const params = new URLSearchParams({
      industryCode: '*',
      pageSize: String(limit),
      industry: '*',
      rating: '',
      ratingChange: '',
      beginTime: beginDate,
      endTime: endDate,
      pageNo: '1',
      fields: '',
      qType: '0',
      orgCode: '',
      code: symbol,
      rcode: '',
    });
    const { text, statusCode } = await request(`${EM_REPORT_ENDPOINT}?${params.toString()}`, { signal });
    return {
      items: parseEastmoneyReports(parseJson(text, '东财研报'), { limit, requestedSymbol: symbol }),
      statusCode,
    };
  }

  async function fetchSinaFlash({ limit, symbol, stockName, sector, query, signal }) {
    const params = new URLSearchParams({
      page: '1',
      page_size: String(limit),
      zhibo_id: '152',
      tag_id: '0',
      dire: 'f',
      dpc: '1',
      pagesize: String(limit),
      type: '0',
    });
    const { text, statusCode } = await request(SINA_FLASH_ENDPOINT + '?' + params.toString(), {
      headers: {
        Referer: SINA_FLASH_REFERER,
        Accept: 'application/json, text/plain, */*',
      },
      signal,
    });
    const items = parseSinaFlash(parseJson(text, '新浪快讯'), { limit });
    return {
      items: filterNewSourceItems(items, { symbol, stockName, sector, query }),
      statusCode,
    };
  }

  async function fetchEastmoneyFlash({ limit, symbol, stockName, sector, query, signal }) {
    const params = new URLSearchParams({
      client: 'web',
      biz: 'web_724',
      fastColumn: '102',
      sortEnd: '',
      pageSize: String(limit),
      req_trace: '1',
    });
    const { text, statusCode } = await request(EM_FLASH_ENDPOINT + '?' + params.toString(), {
      headers: {
        Referer: EM_FLASH_REFERER,
        Accept: 'application/json, text/plain, */*',
      },
      signal,
    });
    const items = parseEastmoneyFlash(parseJson(text, '东财快讯'), { limit });
    return {
      items: filterNewSourceItems(items, { symbol, stockName, sector, query }),
      statusCode,
    };
  }

  async function fetchEastmoneyGuba({ limit, symbol, stockName, sector, query, signal }) {
    const params = new URLSearchParams({
      path: 'newtopic/api/Topic/HomePageListRead',
      param: 'ps=' + limit + '&p=1',
    });
    const { text, statusCode } = await request(GUBA_ENDPOINT + '?' + params.toString(), {
      headers: {
        Referer: GUBA_REFERER,
        Accept: 'application/json, text/javascript, */*; q=0.01',
      },
      signal,
    });
    const items = parseEastmoneyGuba(parseJson(text, '东财股吧'), { limit });
    return {
      items: filterNewSourceItems(items, { symbol, stockName, sector, query }),
      statusCode,
    };
  }

  async function runSource(source, task, signal) {
    const current = nowFn();
    const cooldownUntil = cooldowns.get(source.id);
    if (cooldownUntil && cooldownUntil > current) {
      const seconds = Math.max(1, Math.ceil((cooldownUntil - current) / 1000));
      return {
        id: source.id,
        name: source.name,
        category: source.category,
        ok: false,
        count: 0,
        durationMs: 0,
        statusCode: null,
        error: `源级熔断中，${seconds}s 后重试`,
        code: 'INTEL_COOLDOWN',
        cooldownUntil: new Date(cooldownUntil).toISOString(),
        items: [],
      };
    }
    if (cooldownUntil) cooldowns.delete(source.id);

    const started = current;
    try {
      const { items, statusCode } = await task();
      cooldowns.delete(source.id);
      return {
        id: source.id,
        name: source.name,
        category: source.category,
        ok: true,
        count: items.length,
        durationMs: Math.max(0, nowFn() - started),
        statusCode,
        error: null,
        items,
      };
    } catch (error) {
      const wrapped =
        error instanceof IntelProviderError
          ? error
          : new IntelProviderError('INTEL_BAD_RESPONSE', error?.message ?? String(error));
      const aborted = wrapped.code === 'INTEL_ABORTED' || Boolean(signal?.aborted);
      if (!aborted) cooldowns.set(source.id, nowFn() + cooldownMs);
      return {
        id: source.id,
        name: source.name,
        category: source.category,
        ok: false,
        count: 0,
        durationMs: Math.max(0, nowFn() - started),
        statusCode: wrapped.statusCode ?? null,
        error: aborted ? '请求已取消' : wrapped.message,
        code: wrapped.code,
        items: [],
      };
    }
  }

  async function fetchIntel(input = {}) {
    const query = typeof input.query === 'string' ? input.query.trim() : '';
    const providedSymbol = typeof input.symbol === 'string' ? input.symbol.trim() : '';
    let symbol = SYMBOL_PATTERN.test(providedSymbol) ? providedSymbol : '';
    let keyword = '';

    if (query) {
      if (SYMBOL_PATTERN.test(query)) {
        if (!symbol) symbol = query;
      } else if (!GLOBAL_QUERIES.has(query)) {
        keyword = query;
      }
    }

    let mode = 'keyword';
    if (symbol) mode = 'symbol';
    else if (!query || GLOBAL_QUERIES.has(query)) mode = 'global';

    if (mode === 'keyword' && !keyword) {
      throw new IntelProviderError('INTEL_QUERY_REQUIRED', '请提供股票代码或搜索关键词', { retryable: false });
    }

    const limitValue = Number.isFinite(input.limit) ? Math.floor(Number(input.limit)) : 12;
    const limit = Math.max(1, Math.min(50, limitValue));
    const requestedStock = symbol ? findStock(symbol) : null;
    const stockName =
      (typeof input.stockName === 'string' && input.stockName.trim() !== '' ? input.stockName.trim() : null) ??
      requestedStock?.name ??
      null;
    const sector = requestedStock?.sector ?? null;
    const filterContext = {
      symbol,
      stockName,
      sector,
      query: mode === 'keyword' ? keyword : '',
    };

    const sources = mode === 'global'
      ? GLOBAL_SOURCE_ORDER.map((id) => SOURCE_BY_ID.get(id)).filter(Boolean)
      : INTEL_SOURCES.filter((source) => (symbol ? source.supportsSymbol : source.supportsKeyword));

    const tasks = sources.map((source) => {
      if (source.id === 'eastmoney_news') {
        const newsKeyword = mode === 'global' ? GLOBAL_THEME : keyword || symbol;
        return runSource(
          source,
          () => fetchNews({ keyword: newsKeyword, symbol: symbol || null, stockName, limit, signal: input.signal }),
          input.signal,
        );
      }
      if (source.id === 'cninfo_ann') {
        return runSource(
          source,
          () => fetchCninfo({ symbol: symbol || null, keyword, limit, signal: input.signal }),
          input.signal,
        );
      }
      if (source.id === 'eastmoney_ann') {
        return runSource(
          source,
          () => fetchEastmoneyAnnouncements({ symbol, limit, signal: input.signal }),
          input.signal,
        );
      }
      if (source.id === 'eastmoney_report') {
        return runSource(
          source,
          () => fetchEastmoneyReports({ symbol, limit, signal: input.signal }),
          input.signal,
        );
      }
      if (source.id === 'sina_flash') {
        return runSource(
          source,
          () => fetchSinaFlash({ ...filterContext, limit, signal: input.signal }),
          input.signal,
        );
      }
      if (source.id === 'eastmoney_flash') {
        return runSource(
          source,
          () => fetchEastmoneyFlash({ ...filterContext, limit, signal: input.signal }),
          input.signal,
        );
      }
      return runSource(
        source,
        () => fetchEastmoneyGuba({ ...filterContext, limit, signal: input.signal }),
        input.signal,
      );
    });

    const results = await Promise.all(tasks);
    const rawItems = results.flatMap((result) => result.items);
    const sourcesStatus = results.map(({ items, ...status }) => status);

    return {
      rawItems,
      sourcesStatus,
      fetchedAt: new Date(nowFn()).toISOString(),
    };
  }

  return {
    info: () => INTEL_SOURCES,
    fetchIntel,
  };
}

export default createIntelProvider();

export {
  NEWS_ENDPOINT,
  CNINFO_ENDPOINT,
  CNINFO_STOCK_LIST,
  EM_ANN_ENDPOINT,
  EM_REPORT_ENDPOINT,
  SINA_FLASH_ENDPOINT,
  EM_FLASH_ENDPOINT,
  GUBA_ENDPOINT,
  GLOBAL_THEME,
};
