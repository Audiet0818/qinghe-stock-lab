import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createDefaultIntelService, createIntelService } from '../intel/service.js';
import * as cleaner from '../intel/cleaner.js';
import { FACTOR_CATALOG, summarizeSentiment } from '../intel/sentiment.js';

function tempDatabase() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qinghe-intel-service-'));
  return {
    dir,
    file: path.join(dir, 'intel.sqlite'),
    remove() {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    },
  };
}

function rawItems() {
  return [
    {
      externalId: 'news-1',
      source: 'eastmoney_news',
      sourceName: '东方财富',
      category: 'news',
      symbol: '600519',
      stockName: '贵州茅台',
      rawTitle: '<em>贵州茅台</em>召开2026年第一次临时股东大会',
      rawSummary: '公司&nbsp;审议通过董事会换届议案',
      rawPublishedAt: '2026-12-03 09:00:00',
      url: 'https://finance.eastmoney.com/a/1.html',
    },
    {
      externalId: 'news-2',
      source: 'eastmoney_news',
      sourceName: '东方财富',
      category: 'news',
      symbol: '600519',
      stockName: '贵州茅台',
      rawTitle: '白酒行业周报：高端酒动销回暖',
      rawSummary: '渠道库存回落',
      rawPublishedAt: '2026-12-02 16:30:00',
      url: 'https://finance.eastmoney.com/a/2.html',
    },
    {
      externalId: 'report-1',
      source: 'eastmoney_report',
      sourceName: '东方财富研报',
      category: 'report',
      symbol: '600519',
      stockName: '贵州茅台',
      rawTitle: '贵州茅台：维持买入评级',
      rawSummary: '预测2026年EPS 68.5元',
      rawPublishedAt: '2026-12-01T10:20:30.123',
      url: 'https://pdf.dfcfw.com/pdf/H3_report-1_1.pdf',
      author: '张三',
      rating: '买入',
    },
  ];
}

function createFakeProvider() {
  const state = {
    calls: [],
    failAll: false,
    throwError: false,
    gate: null,
    now: Date.parse('2026-12-03T08:00:00.000Z'),
  };
  return {
    state,
    info() {
      return [
        { id: 'eastmoney_news', name: '东方财富新闻', category: 'news', supportsKeyword: true, supportsSymbol: true },
        { id: 'cninfo_ann', name: '巨潮资讯', category: 'announcement', supportsKeyword: true, supportsSymbol: true },
        { id: 'eastmoney_ann', name: '东方财富公告', category: 'announcement', supportsKeyword: false, supportsSymbol: true },
        { id: 'eastmoney_report', name: '东方财富研报', category: 'report', supportsKeyword: false, supportsSymbol: true },
      ];
    },
    async fetchIntel(args) {
      state.calls.push(args);
      if (state.gate) {
        await state.gate;
      }
      if (state.throwError) {
        throw new Error('network down');
      }
      if (state.failAll) {
        return {
          rawItems: [],
          sourcesStatus: [
            { id: 'eastmoney_news', name: '东方财富新闻', category: 'news', ok: false, count: 0, durationMs: 12, statusCode: 567, error: 'HTTP 567' },
          ],
          fetchedAt: new Date(state.now).toISOString(),
        };
      }
      const items = rawItems();
      return {
        rawItems: items,
        sourcesStatus: [
          { id: 'eastmoney_news', name: '东方财富新闻', category: 'news', ok: true, count: 2, durationMs: 20, statusCode: 200, error: null },
          { id: 'eastmoney_report', name: '东方财富研报', category: 'report', ok: true, count: 1, durationMs: 30, statusCode: 200, error: null },
        ],
        fetchedAt: new Date(state.now).toISOString(),
      };
    },
  };
}

function createFakeSentiment() {
  const sentiments = {
    'news-1': {
      score: 42,
      label: 'bullish',
      confidence: 80,
      intensity: 'medium',
      factors: ['macro_policy'],
      entities: ['贵州茅台'],
      signals: [{ term: '回暖', polarity: 'bullish', weight: 12, factor: 'macro_policy', negated: false }],
      transmission: [{ trigger: '央行/宏观流动性变化', sectors: ['银行'], symbols: ['000001'], direction: 'bullish', impact: '流动性改善' }],
    },
    'news-2': {
      score: -35,
      label: 'bearish',
      confidence: 70,
      intensity: 'medium',
      factors: ['geopolitics'],
      entities: ['白宫'],
      signals: [],
      transmission: [],
    },
    'report-1': {
      score: 0,
      label: 'neutral',
      confidence: 55,
      intensity: 'low',
      factors: ['industry_event'],
      entities: [],
      signals: [],
      transmission: [],
    },
  };
  return {
    FACTOR_CATALOG,
    analyzeSentiment(item) {
      const sentiment = sentiments[item.externalId];
      return sentiment ?? {
        score: 0, label: 'neutral', confidence: 0, intensity: 'low',
        factors: [], entities: [], signals: [], transmission: [],
      };
    },
    summarizeSentiment,
  };
}

function createContext(t, options = {}) {
  const clock = { current: Date.parse('2026-12-03T08:00:00.000Z') };
  const provider = options.provider ?? createFakeProvider();
  const database = options.database ?? tempDatabase();
  let service = createIntelService({
    provider,
    cleaner,
    sentiment: options.sentiment ?? createFakeSentiment(),
    dbPath: database.file,
    now: () => clock.current,
    ttlSeconds: 600,
    intervalSeconds: 900,
    ...options.service,
  });
  t.after(async () => {
    await service.close();
    database.remove();
  });
  return {
    clock,
    provider,
    database,
    service,
    replace(next) {
      service = next;
    },
  };
}

test('intel service: 冷启动 miss，TTL 内 hit，refresh 强制更新并清洗入库', async (t) => {
  const { clock, provider, service } = createContext(t);
  const first = await service.queryIntel({ q: '600519' });

  assert.equal(first.query, '600519');
  assert.equal(first.queryType, 'symbol');
  assert.equal(first.symbol, '600519');
  assert.equal(first.stockName, '贵州茅台');
  assert.equal(first.category, 'all');
  assert.equal(first.sort, 'heat');
  assert.equal(first.metadata.cache, 'miss');
  assert.equal(first.metadata.ttlSeconds, 600);
  assert.equal(first.total, 3);
  assert.deepEqual(first.stats.byCategory, { news: 2, announcement: 0, report: 1, flash: 0, social: 0 });
  assert.equal(first.stats.rawCount, 3);
  assert.equal(first.stats.cleanedCount, 3);
  assert.equal(first.stats.storedCount, 3);
  assert.equal(first.sourcesStatus.length, 2);
  assert.equal(provider.state.calls.length, 1);

  const item = first.items.find((entry) => entry.externalId === undefined && entry.title.includes('股东大会'));
  assert.ok(item);
  assert.equal(item.title, '贵州茅台召开2026年第一次临时股东大会');
  assert.equal(item.rawTitle, '<em>贵州茅台</em>召开2026年第一次临时股东大会');
  assert.equal(item.summary, '公司 审议通过董事会换届议案');
  assert.ok(item.cleaningRules.includes('strip_html'));
  assert.ok(item.cleaningRules.includes('decode_entities'));
  assert.equal(item.source, 'eastmoney_news');
  assert.ok(item.relevanceScore > 0);
  assert.ok(item.heatScore > 0);
  assert.deepEqual(Object.keys(item).sort(), [
    'author', 'category', 'cleaningRules', 'fetchedAt', 'heatScore', 'id', 'mediaName',
    'mergedSources', 'publishedAt', 'rating', 'rawPublishedAt', 'rawSummary', 'rawTitle',
    'relevanceScore', 'sentiment', 'source', 'sourceName', 'stockName', 'summary', 'symbol',
    'title', 'url',
  ]);
  assert.equal(item.sentiment.label, 'bullish');
  assert.equal(item.sentiment.score, 42);
  assert.deepEqual(item.sentiment.factors, ['macro_policy']);
  assert.deepEqual(first.sentimentSummary.counts, { bullish: 1, bearish: 1, neutral: 1, mixed: 0 });
  assert.equal(first.sentimentSummary.overallLabel, 'neutral');
  assert.equal(first.sentimentSummary.factorBreakdown.length, 6);
  assert.equal(first.sentimentSummary.topSignals.length, 3);

  const second = await service.queryIntel({ q: '600519' });
  assert.equal(second.metadata.cache, 'hit');
  assert.equal(provider.state.calls.length, 1);

  clock.current += 601_000;
  const third = await service.queryIntel({ q: '600519' });
  assert.equal(third.metadata.cache, 'miss');
  assert.equal(provider.state.calls.length, 2);

  const refreshed = await service.queryIntel({ q: '600519', refresh: true });
  assert.equal(refreshed.metadata.cache, 'miss');
  assert.equal(provider.state.calls.length, 3);
});

test('intel service: 分类筛选、关键词查询与状态契约', async (t) => {
  const { service } = createContext(t);
  const all = await service.queryIntel({ q: '600519' });
  assert.equal(all.total, 3);

  const reports = await service.queryIntel({ q: '600519', category: 'report', sort: 'relevance', limit: 1 });
  assert.equal(reports.total, 1);
  assert.equal(reports.items.length, 1);
  assert.equal(reports.items[0].category, 'report');
  assert.equal(reports.items[0].author, '张三');
  assert.equal(reports.items[0].rating, '买入');

  const keyword = await service.queryIntel({ q: '白酒' });
  assert.equal(keyword.queryType, 'keyword');
  assert.equal(keyword.symbol, null);

  const status = service.getStatus();
  assert.equal(status.sources.length, 4);
  assert.equal(status.storage.engine, 'SQLite');
  assert.equal(status.storage.totalItems, 3);
  assert.ok(status.storage.totalQueries >= 2);
  assert.ok(status.storage.totalJobs >= 2);
  assert.equal(status.cache.ttlSeconds, 600);
  assert.ok(status.cache.hitRate >= 0 && status.cache.hitRate <= 1);
  assert.equal(status.scheduler.enabled, false);
  assert.equal(status.scheduler.intervalSeconds, 900);
  assert.ok(status.lastSuccessAt);
  assert.equal(status.factors.length, 6);
  assert.equal(status.factors[0].id, 'geopolitics');
  assert.deepEqual(status.sentimentDistribution, {
    bullish: 1,
    bearish: 1,
    neutral: 1,
    mixed: 0,
    total: 3,
    bullishRatio: 0.3333,
    bearishRatio: 0.3333,
  });
  assert.deepEqual(status.storage.byCategory, { news: 2, announcement: 0, report: 1, flash: 0, social: 0 });

  await assert.rejects(service.queryIntel({ q: '600519', category: 'bad' }), (error) => (
    error.code === 'INVALID_CATEGORY' && error.status === 400
  ));
  await assert.rejects(service.queryIntel({ q: '600519', sort: 'bad' }), (error) => (
    error.code === 'INVALID_SORT' && error.status === 400
  ));
  await assert.rejects(service.queryIntel({ q: '600519', sentiment: 'bad' }), (error) => (
    error.code === 'INVALID_SENTIMENT' && error.status === 400
  ));
  await assert.rejects(service.queryIntel({ q: '600519', factor: 'bad' }), (error) => (
    error.code === 'INVALID_FACTOR' && error.status === 400
  ));
  await assert.rejects(service.queryIntel({ q: '600519', limit: 101 }), (error) => (
    error.code === 'INVALID_LIMIT' && error.status === 400
  ));
});

test('intel service: 同 query 并发只触发一次 provider 抓取', async (t) => {
  const provider = createFakeProvider();
  let release;
  provider.state.gate = new Promise((resolve) => {
    release = resolve;
  });
  const { service } = createContext(t, { provider });

  const first = service.queryIntel({ q: '600519' });
  await new Promise((resolve) => setImmediate(resolve));
  const second = service.queryIntel({ q: '600519' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(provider.state.calls.length, 1);

  release();
  provider.state.gate = null;
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.metadata.cache, 'miss');
  assert.equal(b.metadata.cache, 'miss');
  assert.equal(provider.state.calls.length, 1);
});

test('intel service: 全部源失败时旧缓存 stale，无缓存 502', async (t) => {
  const context = createContext(t);
  const first = await context.service.queryIntel({ q: '600519' });
  assert.equal(first.metadata.cache, 'miss');
  context.provider.state.failAll = true;

  const stale = await context.service.queryIntel({ q: '600519', refresh: true });
  assert.equal(stale.metadata.cache, 'stale');
  assert.equal(stale.total, 3);
  assert.equal(stale.metadata.fetchedAt, first.metadata.fetchedAt);
  assert.equal(stale.sourcesStatus[0].ok, false);

  const emptyContext = createContext(t);
  emptyContext.provider.state.throwError = true;
  await assert.rejects(emptyContext.service.queryIntel({ q: '000001' }), (error) => (
    error.code === 'INTEL_UPSTREAM_UNAVAILABLE' && error.status === 502
  ));
});

test('intel service: 采集任务串行排队，同任务合并，完成后更新 job', async (t) => {
  const provider = createFakeProvider();
  let release;
  provider.state.gate = new Promise((resolve) => {
    release = resolve;
  });
  const { service } = createContext(t, { provider });

  const first = service.requestCollect({ query: '600519' });
  assert.equal(first.merged, false);
  assert.equal(first.queued, false);
  assert.equal(first.job.status, 'running');
  assert.equal(first.job.type, 'manual');

  const same = service.requestCollect({ query: '600519' });
  assert.equal(same.merged, true);
  assert.equal(same.queued, false);
  assert.equal(same.job.id, first.job.id);

  const second = service.requestCollect({ query: '300750' });
  assert.equal(second.merged, false);
  assert.equal(second.queued, true);
  assert.equal(second.job.status, 'queued');

  release();
  provider.state.gate = null;
  await first.entry.done;
  await second.entry.done;

  assert.equal(first.entry.job.status, 'success');
  assert.equal(first.entry.job.successCount, 1);
  assert.equal(first.entry.job.failureCount, 0);
  assert.equal(second.entry.job.status, 'success');
  assert.equal(second.entry.job.successCount, 1);
  assert.equal(service.listJobs().total, 2);
  assert.equal(service.listJobs().items[0].status, 'success');

  assert.throws(() => service.requestCollect({ symbols: Array.from({ length: 21 }, (_, i) => String(i).padStart(6, '0')) }), (error) => (
    error.code === 'INVALID_SYMBOLS' && error.status === 400
  ));
});

test('intel service: 定时任务与启动预热复用未过期缓存', async (t) => {
  const { provider, service } = createContext(t);
  await service.queryIntel({ q: '600519' });
  await service.queryIntel({ q: '300750' });
  const calls = provider.state.calls.length;

  const warm = service.prewarm();
  assert.equal(warm.job, null);
  assert.equal(warm.cached, true);
  assert.equal(provider.state.calls.length, calls);

  service.startScheduler();
  const status = service.getStatus();
  assert.equal(status.scheduler.enabled, true);
  assert.ok(status.scheduler.nextRunAt);
  service.stopScheduler();
  assert.equal(service.getStatus().scheduler.enabled, false);
});

test('intel service: global 雷达、情感过滤、因子筛选与绝对值排序', async (t) => {
  const { service, provider } = createContext(t);

  const radar = await service.getRadar({ limit: 2 });
  assert.equal(radar.query, 'global');
  assert.equal(radar.queryType, 'global');
  assert.equal(radar.symbol, null);
  assert.equal(radar.metadata.cache, 'miss');
  assert.equal(radar.total, 3);
  assert.equal(radar.items.length, 2);
  assert.equal(provider.state.calls[0].query, 'global');
  assert.equal(radar.sentimentSummary.counts.bullish, 1);
  assert.equal(radar.sentimentSummary.counts.bearish, 1);

  const cached = await service.getRadar({ limit: 1 });
  assert.equal(cached.metadata.cache, 'hit');
  assert.equal(cached.items.length, 1);
  assert.equal(provider.state.calls.length, 1);

  const bullish = await service.queryIntel({ q: '600519', sentiment: 'bullish' });
  assert.equal(bullish.total, 1);
  assert.equal(bullish.items[0].sentiment.label, 'bullish');
  assert.equal(bullish.items[0].sentiment.score, 42);
  // 情感面板基于当前查询与分类聚合，不随情感/因素标签筛选而收缩。
  assert.deepEqual(bullish.sentimentSummary.counts, { bullish: 1, bearish: 1, neutral: 1, mixed: 0 });

  const geopolitical = await service.queryIntel({ q: '600519', factor: 'geopolitics' });
  assert.equal(geopolitical.total, 1);
  assert.equal(geopolitical.items[0].title.includes('周报'), true);

  const byMagnitude = await service.queryIntel({ q: '600519', sort: 'sentiment_abs' });
  assert.deepEqual(byMagnitude.items.map((item) => item.sentiment.label), ['bullish', 'bearish', 'neutral']);

  const mixed = await service.queryIntel({ q: '600519', sentiment: 'mixed' });
  assert.equal(mixed.total, 0);
});

test('intel service: 默认工厂加载真实 cleaner 与 sentiment 模块', async (t) => {
  const database = tempDatabase();
  const provider = createFakeProvider();
  const service = await createDefaultIntelService({
    provider,
    dbPath: database.file,
    now: () => Date.parse('2026-12-03T08:00:00.000Z'),
    ttlSeconds: 600,
    intervalSeconds: 900,
  });
  t.after(async () => {
    await service.close();
    database.remove();
  });

  const result = await service.queryIntel({ q: '600519' });
  const item = result.items.find((entry) => entry.title.includes('股东大会'));
  assert.ok(item);
  assert.ok(item.sentiment.factors.includes('governance_reg'));
  assert.equal(service.getStatus().factors.length, 6);
  assert.equal(service.getStatus().factors[1].id, 'macro_policy');
  assert.equal(result.sentimentSummary.factorBreakdown.length, 6);
});

test('intel service: 从 QINGHE_INTEL_* 环境变量读取 TTL 与间隔，显式参数优先', async () => {
  const previousTtl = process.env.QINGHE_INTEL_TTL_SECONDS;
  const previousInterval = process.env.QINGHE_INTEL_INTERVAL_SECONDS;
  try {
    process.env.QINGHE_INTEL_TTL_SECONDS = '123';
    process.env.QINGHE_INTEL_INTERVAL_SECONDS = '456';
    const fromEnv = createIntelService({
      provider: createFakeProvider(),
      cleaner,
      dbPath: ':memory:',
    });
    assert.equal(fromEnv.config.ttlSeconds, 123);
    assert.equal(fromEnv.config.intervalSeconds, 456);
    await fromEnv.close();
  } finally {
    if (previousTtl === undefined) delete process.env.QINGHE_INTEL_TTL_SECONDS;
    else process.env.QINGHE_INTEL_TTL_SECONDS = previousTtl;
    if (previousInterval === undefined) delete process.env.QINGHE_INTEL_INTERVAL_SECONDS;
    else process.env.QINGHE_INTEL_INTERVAL_SECONDS = previousInterval;
  }

  const explicit = createIntelService({
    provider: createFakeProvider(),
    cleaner,
    dbPath: ':memory:',
    ttlSeconds: 7,
    intervalSeconds: 8,
  });
  assert.equal(explicit.config.ttlSeconds, 7);
  assert.equal(explicit.config.intervalSeconds, 8);
  await explicit.close();
});

test('intel service: SQLite 重启后查询缓存仍命中且数据保留', async (t) => {
  const database = tempDatabase();
  const clock = { current: Date.parse('2026-12-03T08:00:00.000Z') };
  const firstProvider = createFakeProvider();
  let service = createIntelService({
    provider: firstProvider,
    cleaner,
    dbPath: database.file,
    now: () => clock.current,
    ttlSeconds: 600,
  });
  t.after(async () => {
    await service.close();
    database.remove();
  });

  await service.queryIntel({ q: '600519' });
  assert.equal(firstProvider.state.calls.length, 1);
  await service.close();

  const secondProvider = createFakeProvider();
  service = createIntelService({
    provider: secondProvider,
    cleaner,
    dbPath: database.file,
    now: () => clock.current,
    ttlSeconds: 600,
  });
  const cached = await service.queryIntel({ q: '600519' });
  assert.equal(cached.metadata.cache, 'hit');
  assert.equal(cached.total, 3);
  assert.equal(secondProvider.state.calls.length, 0);
  assert.ok(service.getStatus().lastSuccessAt);
});
