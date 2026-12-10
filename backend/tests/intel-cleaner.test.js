
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  cleanText,
  normalizeTimestamp,
  computeDedupeKey,
  deduplicateItems,
  scoreItems,
  cleanIntelItem,
  cleanAndProcessItems,
} from '../intel/cleaner.js';

const NOW_MS = Date.parse('2026-12-10T12:00:00+08:00');

test('cleanText 按固定顺序执行 HTML、实体、空白、模板与公司名前缀清洗', () => {
  const result = cleanText('<p>原标题：<em>白酒</em>&nbsp;概念&nbsp;表现强势（完）</p>', { stockName: '贵州茅台' });
  assert.equal(result.cleaned, '白酒 概念 表现强势');
  assert.deepEqual(result.rulesApplied, ['strip_html', 'decode_entities', 'nfkc_whitespace', 'remove_boilerplate']);
});

test('cleanText 去掉重复的公司名前缀但保留正文中的公司名', () => {
  assert.deepEqual(
    cleanText('贵州茅台:贵州茅台第五届董事会2026年度第八次会议决议公告', { stockName: '贵州茅台' }),
    {
      cleaned: '贵州茅台第五届董事会2026年度第八次会议决议公告',
      rulesApplied: ['trim_company_prefix'],
    },
  );
  assert.equal(
    cleanText('贵州茅台:贵州茅台第五届董事会2026年度第八次会议决议公告').cleaned,
    '贵州茅台第五届董事会2026年度第八次会议决议公告',
  );
  assert.equal(
    cleanText('贵州茅台:第五届董事会2026年度第八次会议决议公告', { stockName: '贵州茅台' }).cleaned,
    '贵州茅台:第五届董事会2026年度第八次会议决议公告',
  );
  assert.equal(
    cleanText('贵州茅台:贵州茅台第五届董事会2026年度第八次会议决议公告', { stripCompanyPrefix: false }).cleaned,
    '贵州茅台:贵州茅台第五届董事会2026年度第八次会议决议公告',
  );
});

test('cleanText 解码命名实体与数字实体，但保留未知实体文本', () => {
  const result = cleanText('A&amp;B &#39;引号&#39; &#x4e2d; &unknown;');
  assert.equal(result.cleaned, "A&B '引号' 中 &unknown;");
  assert.deepEqual(result.rulesApplied, ['decode_entities']);
});

test('cleanText 移除常见模板尾巴，且不误删正文括号', () => {
  assert.equal(cleanText('公告（完）').cleaned, '公告');
  assert.equal(cleanText('公告 更多>>').cleaned, '公告');
  assert.equal(cleanText('公告 责任编辑：李四').cleaned, '公告');
  assert.equal(cleanText('关于（完）整性之说明').cleaned, '关于(完)整性之说明');
});

test('normalizeTimestamp 支持契约中的三种真实时间格式并输出 +08:00', () => {
  const cases = [
    ['2026-12-10 10:24:22', '2026-12-10T10:24:22+08:00'],
    ['2026-11-27 17:35:56:428', '2026-11-27T17:35:56+08:00'],
    ['2026-11-19 00:00:00.000', '2026-11-19T00:00:00+08:00'],
    [1795795200000, '2026-11-28T00:00:00+08:00'],
    ['1795795200000', '2026-11-28T00:00:00+08:00'],
    ['1795795200', '2026-11-28T00:00:00+08:00'],
    ['2026-11-28', '2026-11-28T00:00:00+08:00'],
    ['2026-12-03T08:14:33Z', '2026-12-03T16:14:33+08:00'],
    ['2026-12-03T16:14:33+08:00', '2026-12-03T16:14:33+08:00'],
    [new Date('2026-12-03T08:14:33Z'), '2026-12-03T16:14:33+08:00'],
  ];
  for (const [raw, expected] of cases) {
    const result = normalizeTimestamp(raw);
    assert.equal(result.iso, expected, String(raw));
  }
  assert.deepEqual(normalizeTimestamp('2026-12-03T16:14:33+08:00').rulesApplied, []);
  assert.deepEqual(normalizeTimestamp('2026-12-03T08:14:33Z').rulesApplied, ['normalize_time']);
});

test('normalizeTimestamp 对非法日期、非法时间和空值返回 null', () => {
  for (const raw of ['2026-02-30 10:00:00', '2026-13-01', '2026-12-10 25:00:00', 'not-a-date', '', null, undefined, NaN]) {
    assert.deepEqual(normalizeTimestamp(raw), { iso: null, rulesApplied: [] }, String(raw));
  }
});

test('computeDedupeKey 跨源同标题同日期得到同一键，跨年/跨代码得到不同键', () => {
  const clean = {
    symbol: '600519',
    title: '贵州茅台第五届董事会2026年度第八次会议决议公告',
    publishedAt: '2026-11-28T00:00:00+08:00',
  };
  const raw = {
    symbol: '600519',
    title: '<em>贵州茅台</em>:贵州茅台第五届董事会2026年度第八次会议决议公告',
    rawPublishedAt: '2026-11-28 00:00:00',
  };
  const key = computeDedupeKey(clean);
  assert.match(key, /^[0-9a-f]{24}$/);
  assert.equal(computeDedupeKey(raw), key);
  assert.notEqual(computeDedupeKey({ ...clean, publishedAt: '2025-11-28T00:00:00+08:00' }), key);
  assert.notEqual(computeDedupeKey({ ...clean, symbol: '000001' }), key);
});

test('deduplicateItems 合并跨源公告并优先保留信息更完整的一条', () => {
  const cninfo = {
    externalId: '1225692814',
    source: 'cninfo_ann',
    sourceName: '巨潮资讯公告',
    category: 'announcement',
    symbol: '600519',
    stockName: '贵州茅台',
    title: '贵州茅台第五届董事会2026年度第八次会议决议公告',
    summary: '',
    publishedAt: '2026-11-28T00:00:00+08:00',
    url: 'https://static.cninfo.com.cn/finalpage/2026-11-28/1225692814.PDF',
    author: null,
    rating: null,
    cleaningRules: ['strip_html', 'normalize_time'],
    mergedSources: ['cninfo_ann'],
  };
  const eastmoney = {
    ...cninfo,
    externalId: 'AN202611271832113732',
    source: 'eastmoney_ann',
    sourceName: '东方财富公告',
    summary: '分配预案、董事会决议公告',
    url: 'https://data.eastmoney.com/notices/detail/600519/AN202611271832113732.html',
    cleaningRules: ['normalize_time'],
    mergedSources: ['eastmoney_ann'],
  };
  const other = {
    ...cninfo,
    externalId: '1225692800',
    title: '贵州茅台2025年第三季度报告',
    publishedAt: '2025-10-30T00:00:00+08:00',
    mergedSources: ['cninfo_ann'],
  };

  const result = deduplicateItems([cninfo, eastmoney, other]);
  assert.equal(result.rawCount, 3);
  assert.equal(result.cleanedCount, 3);
  assert.equal(result.dedupedCount, 1);

  const merged = result.items.find((item) => item.symbol === '600519' && item.publishedAt.startsWith('2026-11-28'));
  assert.equal(merged.source, 'eastmoney_ann');
  assert.equal(merged.summary, '分配预案、董事会决议公告');
  assert.deepEqual(merged.mergedSources, ['cninfo_ann', 'eastmoney_ann']);
  assert.deepEqual(merged.cleaningRules, ['strip_html', 'normalize_time']);
  assert.equal(result.items[0].publishedAt.startsWith('2026-11-28'), true);
});

test('scoreItems 按代码、公司名和关键词加权，并给出 0..100 的相关度', () => {
  const base = {
    symbol: '600519',
    stockName: '贵州茅台',
    title: '贵州茅台发布董事会决议公告',
    summary: '',
    publishedAt: '2026-12-10T10:00:00+08:00',
  };
  const [bySymbol, byName, byTitle, bySummary, unrelated] = scoreItems(
    [
      { ...base, category: 'announcement' },
      { ...base, symbol: null, stockName: null, title: '贵州茅台发布董事会决议公告' },
      { ...base, symbol: null, stockName: null, title: '白酒概念表现强势' },
      { ...base, symbol: null, stockName: null, title: '市场观察', summary: '白酒板块回暖' },
      { ...base, symbol: null, stockName: null, title: '半导体设备', summary: '芯片订单' },
    ],
    { symbol: '600519', query: '白酒', stockName: '贵州茅台', nowMs: NOW_MS },
  );
  assert.equal(bySymbol.relevanceScore, 80);
  assert.equal(byName.relevanceScore, 25);
  assert.equal(byTitle.relevanceScore, 30);
  assert.equal(bySummary.relevanceScore, 15);
  assert.equal(unrelated.relevanceScore, 0);
  for (const item of [bySymbol, byName, byTitle, bySummary, unrelated]) {
    assert.ok(item.relevanceScore >= 0 && item.relevanceScore <= 100);
    assert.ok(item.heatScore >= 0 && item.heatScore <= 100);
  }
});

test('scoreItems 的热度随时间衰减，来源权重与跨源印证会加分', () => {
  const recent = {
    symbol: '600519',
    stockName: '贵州茅台',
    title: '贵州茅台公告',
    summary: '',
    publishedAt: '2026-12-10T10:00:00+08:00',
    mergedSources: ['cninfo_ann'],
  };
  const old = { ...recent, publishedAt: '2026-11-01T10:00:00+08:00' };
  const [recentAnn, oldAnn, oldNews, oldReport, oldCross, oldFlash, oldSocial] = scoreItems(
    [
      { ...recent, category: 'announcement' },
      { ...old, category: 'announcement' },
      { ...old, category: 'news' },
      { ...old, category: 'report' },
      { ...old, category: 'news', mergedSources: ['cninfo_ann', 'eastmoney_ann'] },
      { ...old, category: 'flash' },
      { ...old, category: 'social' },
    ],
    { nowMs: NOW_MS },
  );
  assert.ok(recentAnn.heatScore > oldAnn.heatScore);
  assert.ok(oldAnn.heatScore > oldReport.heatScore);
  assert.ok(oldReport.heatScore > oldNews.heatScore);
  assert.equal(oldCross.heatScore, oldNews.heatScore + 12);
  assert.equal(oldAnn.heatScore, 55);
  assert.equal(oldReport.heatScore, 51);
  assert.equal(oldFlash.heatScore, 48);
  assert.equal(oldNews.heatScore, 47);
  assert.equal(oldSocial.heatScore, 45);
});

test('cleanAndProcessItems 端到端清洗、跨源去重、评分并保留原始字段', () => {
  const rawItems = [
    {
      externalId: '202612103952129156',
      source: 'eastmoney_news',
      sourceName: '东方财富新闻',
      category: 'news',
      symbol: null,
      stockName: null,
      rawTitle: '<em>白酒</em>概念表现强势',
      rawSummary: '酒鬼酒、青海春天涨停',
      rawPublishedAt: '2026-12-10 10:24:22',
      url: 'https://finance.eastmoney.com/a/202612103952129156.html',
      mediaName: '第一财经',
      author: null,
      rating: null,
      extra: {},
    },
    {
      externalId: '1225692814',
      source: 'cninfo_ann',
      sourceName: '巨潮资讯公告',
      category: 'announcement',
      symbol: '600519',
      stockName: '贵州茅台',
      rawTitle: '贵州茅台第五届董事会2026年度第八次会议决议公告',
      rawSummary: '',
      rawPublishedAt: 1795795200000,
      url: 'https://static.cninfo.com.cn/finalpage/2026-11-28/1225692814.PDF',
      mediaName: '巨潮资讯',
      author: null,
      rating: null,
      extra: {},
    },
    {
      externalId: 'AN202611271832113732',
      source: 'eastmoney_ann',
      sourceName: '东方财富公告',
      category: 'announcement',
      symbol: '600519',
      stockName: '贵州茅台',
      rawTitle: '贵州茅台:贵州茅台第五届董事会2026年度第八次会议决议公告',
      rawSummary: '分配预案、董事会决议公告',
      rawPublishedAt: '2026-11-28 00:00:00',
      url: 'https://data.eastmoney.com/notices/detail/600519/AN202611271832113732.html',
      mediaName: '东方财富',
      author: null,
      rating: null,
      extra: {},
    },
    {
      externalId: 'AP202611191831864270',
      source: 'eastmoney_report',
      sourceName: '东方财富研报',
      category: 'report',
      symbol: '600519',
      stockName: '贵州茅台',
      rawTitle: '利润略超预期，盈利筑底企稳',
      rawSummary: '中邮证券 · 评级 买入',
      rawPublishedAt: '2026-11-19 00:00:00.000',
      url: 'https://pdf.dfcfw.com/pdf/H3_AP202611191831864270_1.pdf',
      mediaName: '中邮证券',
      author: '蔡雪昱、张子健',
      rating: '买入',
      extra: {},
    },
  ];

  const result = cleanAndProcessItems(rawItems, { query: '白酒', nowMs: NOW_MS });
  assert.equal(result.stats.rawCount, 4);
  assert.equal(result.stats.cleanedCount, 4);
  assert.equal(result.stats.dedupedCount, 1);
  assert.equal(result.items.length, 3);
  assert.deepEqual(Object.keys(result.stats.byCategory).sort(), ['announcement', 'news', 'report']);
  assert.equal(result.stats.byCategory.news, 1);
  assert.equal(result.stats.byCategory.report, 1);
  assert.equal(result.stats.byCategory.announcement, 1);

  const announcement = result.items.find((item) => item.category === 'announcement');
  assert.equal(announcement.title, '贵州茅台第五届董事会2026年度第八次会议决议公告');
  assert.equal(announcement.rawTitle, '贵州茅台:贵州茅台第五届董事会2026年度第八次会议决议公告');
  assert.equal(announcement.publishedAt, '2026-11-28T00:00:00+08:00');
  assert.deepEqual(announcement.mergedSources, ['cninfo_ann', 'eastmoney_ann']);
  assert.ok(announcement.relevanceScore >= 0);

  const news = result.items.find((item) => item.category === 'news');
  assert.equal(news.title, '白酒概念表现强势');
  assert.equal(news.relevanceScore, 30);
  assert.equal(news.heatScore >= 0, true);
});

test('cleanAndProcessItems 丢弃空标题并容忍 null 条目', () => {
  const result = cleanAndProcessItems([
    null,
    { rawTitle: '<p> </p>', rawSummary: '', rawPublishedAt: 'bad-date', source: 'eastmoney_news', category: 'news' },
  ], { nowMs: NOW_MS });
  assert.equal(result.stats.rawCount, 2);
  assert.equal(result.stats.cleanedCount, 0);
  assert.deepEqual(result.items, []);
});

test('cleanIntelItem 对 flash 拆分【标题】正文，原有正文优先且保留原始串', () => {
  const item = cleanIntelItem({
    externalId: 'flash-1',
    source: 'sina_flash',
    sourceName: '新浪财经7×24',
    category: 'flash',
    rawTitle: '【布伦特原油期货涨幅扩大至1%】布伦特原油期货涨幅扩大至1%，报90.622美元/桶。',
    rawSummary: '',
    rawPublishedAt: '2026-12-10 21:18:00',
    url: 'https://example.com/flash',
  });
  assert.equal(item.title, '布伦特原油期货涨幅扩大至1%');
  assert.match(item.summary, /90\.622/);
  assert.equal(item.rawTitle, '【布伦特原油期货涨幅扩大至1%】布伦特原油期货涨幅扩大至1%，报90.622美元/桶。');
  assert.equal(item.rawSummary, '');
  assert.equal(item.publishedAt, '2026-12-10T21:18:00+08:00');

  const kept = cleanIntelItem({
    category: 'flash',
    source: 'eastmoney_flash',
    rawTitle: '【贵州茅台增持】正文补充',
    rawSummary: '接口给出的独立摘要',
  });
  assert.equal(kept.title, '贵州茅台增持');
  assert.equal(kept.summary, '接口给出的独立摘要');
});

test('cleanAndProcessItems 为每条结果挂载情感与传导分析', () => {
  const result = cleanAndProcessItems([
    {
      externalId: 'sent-1',
      source: 'eastmoney_news',
      sourceName: '东方财富新闻',
      category: 'news',
      rawTitle: '英伟达业绩超预期，黄仁勋称订单增长',
      rawSummary: '',
      rawPublishedAt: '2026-12-10 10:00:00',
      url: 'https://example.com/sent',
    },
  ], { nowMs: NOW_MS });
  assert.equal(result.items.length, 1);
  const sentiment = result.items[0].sentiment;
  assert.equal(sentiment.label, 'bullish');
  assert.ok(sentiment.score > 0);
  assert.ok(sentiment.confidence > 0);
  assert.ok(sentiment.factors.includes('industry_event'));
  assert.deepEqual(sentiment.entities, ['英伟达', '黄仁勋']);
  assert.ok(Array.isArray(sentiment.transmission));
  assert.ok(sentiment.transmission.length > 0);
});

test('cleanIntelItem 保留原始串并记录清洗规则，非法时间不抛出', () => {
  const item = cleanIntelItem({
    externalId: 'x1',
    source: 'eastmoney_news',
    sourceName: '东方财富新闻',
    category: 'news',
    symbol: null,
    stockName: null,
    rawTitle: ' <em>白酒</em>  概念 ',
    rawSummary: ' &#39;摘要&#39; ',
    rawPublishedAt: 'not-a-date',
    url: 'https://example.com/a',
    mediaName: '测试',
    author: null,
    rating: null,
    extra: {},
  });
  assert.equal(item.title, '白酒 概念');
  assert.equal(item.summary, "'摘要'");
  assert.equal(item.publishedAt, null);
  assert.equal(item.rawTitle, ' <em>白酒</em>  概念 ');
  assert.equal(item.rawPublishedAt, 'not-a-date');
  assert.deepEqual(item.cleaningRules, ['strip_html', 'decode_entities', 'nfkc_whitespace']);
  assert.deepEqual(item.mergedSources, ['eastmoney_news']);
});
