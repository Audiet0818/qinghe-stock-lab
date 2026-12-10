import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../app.js';
import * as cleaner from '../intel/cleaner.js';
import { FACTOR_CATALOG, summarizeSentiment } from '../intel/sentiment.js';

function tempDatabase() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qinghe-intel-api-'));
  return {
    dir,
    file: path.join(dir, 'intel.sqlite'),
    remove() {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    },
  };
}

function createFakeProvider() {
  const state = { calls: [], gate: null, failAll: false };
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
      if (state.failAll) {
        return {
          rawItems: [],
          sourcesStatus: [{ id: 'eastmoney_news', ok: false, count: 0, durationMs: 9, statusCode: 567, error: 'HTTP 567' }],
          fetchedAt: '2026-12-03T08:00:00.000Z',
        };
      }
      return {
        rawItems: [
          {
            externalId: 'api-1',
            source: 'eastmoney_news',
            sourceName: '东方财富',
            category: 'news',
            symbol: '600519',
            stockName: '贵州茅台',
            rawTitle: '<em>贵州茅台</em>召开股东大会',
            rawSummary: '公司&nbsp;公告',
            rawPublishedAt: '2026-12-03 09:00:00',
            url: 'https://finance.eastmoney.com/a/api-1.html',
          },
          {
            externalId: 'api-2',
            source: 'eastmoney_report',
            sourceName: '东方财富研报',
            category: 'report',
            symbol: '600519',
            stockName: '贵州茅台',
            rawTitle: '贵州茅台：维持买入评级',
            rawSummary: '预测2026年EPS',
            rawPublishedAt: '2026-12-02 10:00:00',
            url: 'https://pdf.dfcfw.com/pdf/H3_api-2_1.pdf',
            author: '李四',
            rating: '买入',
          },
        ],
        sourcesStatus: [
          { id: 'eastmoney_news', name: '东方财富新闻', category: 'news', ok: true, count: 1, durationMs: 10, statusCode: 200, error: null },
          { id: 'eastmoney_report', name: '东方财富研报', category: 'report', ok: true, count: 1, durationMs: 11, statusCode: 200, error: null },
        ],
        fetchedAt: '2026-12-03T08:00:00.000Z',
      };
    },
  };
}

function createFakeSentiment() {
  return {
    FACTOR_CATALOG,
    analyzeSentiment(item) {
      if (item.externalId === 'api-1') {
        return {
          score: 42, label: 'bullish', confidence: 80, intensity: 'medium',
          factors: ['macro_policy'], entities: ['贵州茅台'],
          signals: [{ term: '回暖', polarity: 'bullish', weight: 12, factor: 'macro_policy', negated: false }],
          transmission: [],
        };
      }
      if (item.externalId === 'api-2') {
        return {
          score: -30, label: 'bearish', confidence: 70, intensity: 'medium',
          factors: ['geopolitics'], entities: [], signals: [], transmission: [],
        };
      }
      return {
        score: 0, label: 'neutral', confidence: 0, intensity: 'low',
        factors: [], entities: [], signals: [], transmission: [],
      };
    },
    summarizeSentiment,
  };
}

async function startApp(t, options = {}) {
  const database = tempDatabase();
  const provider = options.provider ?? createFakeProvider();
  const app = createApp({
    serveStatic: false,
    live: false,
    intelProvider: provider,
    intelCleaner: cleaner,
    intelSentiment: options.sentiment ?? createFakeSentiment(),
    intelDbPath: database.file,
    now: () => Date.parse('2026-12-03T08:00:00.000Z'),
    ...options.app,
  });
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    await app.locals.intelApi.close();
    await new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections?.();
    });
    database.remove();
  });
  return { app, server, base, provider, database };
}

test('intel api: demo 健康检查不加载场外信息，GET /api/intel 契约字段齐全', async (t) => {
  const { app, base, provider } = await startApp(t);

  const health = await fetch(base + '/api/health');
  assert.equal(health.status, 200);
  const healthBody = await health.json();
  assert.equal(healthBody.dataSource, 'mock');
  assert.equal(provider.state.calls.length, 0);
  assert.equal(app.locals.intelApi.enabled, true);

  const response = await fetch(base + '/api/intel?q=600519');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(Object.keys(body).sort(), [
    'category', 'items', 'metadata', 'query', 'queryType', 'sentimentSummary', 'sort',
    'sourcesStatus', 'stats', 'stockName', 'symbol', 'total',
  ]);
  assert.equal(body.query, '600519');
  assert.equal(body.queryType, 'symbol');
  assert.equal(body.symbol, '600519');
  assert.equal(body.stockName, '贵州茅台');
  assert.equal(body.category, 'all');
  assert.equal(body.sort, 'heat');
  assert.equal(body.total, 2);
  assert.equal(body.items.length, 2);
  assert.deepEqual(body.metadata, { cache: 'miss', fetchedAt: '2026-12-03T08:00:00.000Z', ttlSeconds: 600 });
  assert.equal(body.stats.rawCount, 2);
  assert.equal(body.stats.storedCount, 2);
  assert.deepEqual(body.stats.byCategory, { news: 1, announcement: 0, report: 1, flash: 0, social: 0 });
  assert.equal(body.sourcesStatus.length, 2);
  assert.equal(body.items[0].title.includes('<em>'), false);
  assert.equal(body.items.find((item) => item.category === 'report').author, '李四');
  assert.equal(body.items.find((item) => item.category === 'report').sentiment.label, 'bearish');
  assert.deepEqual(body.sentimentSummary.counts, { bullish: 1, bearish: 1, neutral: 0, mixed: 0 });
  assert.equal(body.sentimentSummary.factorBreakdown.length, 6);
  assert.equal(provider.state.calls.length, 1);

  const cached = await fetch(base + '/api/intel?q=600519');
  assert.equal(cached.status, 200);
  assert.equal((await cached.json()).metadata.cache, 'hit');
  assert.equal(provider.state.calls.length, 1);

  const report = await fetch(base + '/api/intel?q=600519&category=report&sort=relevance&limit=1');
  const reportBody = await report.json();
  assert.equal(report.status, 200);
  assert.equal(reportBody.total, 1);
  assert.equal(reportBody.items[0].category, 'report');

  const bullish = await fetch(base + '/api/intel?q=600519&sentiment=bullish');
  assert.equal(bullish.status, 200);
  assert.equal((await bullish.json()).total, 1);

  const geopolitical = await fetch(base + '/api/intel?q=600519&factor=geopolitics');
  assert.equal(geopolitical.status, 200);
  const geopoliticalBody = await geopolitical.json();
  assert.equal(geopoliticalBody.total, 1);
  assert.equal(geopoliticalBody.items[0].category, 'report');

  const magnitude = await fetch(base + '/api/intel?q=600519&sort=sentiment_abs');
  const magnitudeBody = await magnitude.json();
  assert.deepEqual(magnitudeBody.items.map((item) => item.sentiment.label), ['bullish', 'bearish']);
});

test('intel api: status/jobs/collect 契约与异步 202 生命周期', async (t) => {
  const { app, base, provider } = await startApp(t);
  const service = await app.locals.intelApi.getService();

  const status = await fetch(base + '/api/intel/status');
  assert.equal(status.status, 200);
  const statusBody = await status.json();
  assert.deepEqual(Object.keys(statusBody).sort(), [
    'cache', 'factors', 'lastSuccessAt', 'observedAt', 'scheduler', 'sentimentDistribution',
    'sources', 'storage',
  ]);
  assert.equal(statusBody.factors.length, 6);
  assert.equal(statusBody.factors[0].id, 'geopolitics');
  assert.deepEqual(statusBody.sentimentDistribution, {
    bullish: 0, bearish: 0, neutral: 0, mixed: 0, total: 0, bullishRatio: 0, bearishRatio: 0,
  });
  assert.equal(statusBody.storage.engine, 'SQLite');
  assert.equal(statusBody.storage.persistent, true);
  assert.equal(statusBody.scheduler.enabled, false);
  assert.equal(statusBody.scheduler.intervalSeconds, 900);
  assert.equal(statusBody.cache.ttlSeconds, 600);

  let release;
  provider.state.gate = new Promise((resolve) => {
    release = resolve;
  });
  const collect = await fetch(base + '/api/intel/collect', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: '600519' }),
  });
  assert.equal(collect.status, 202);
  const collectBody = await collect.json();
  assert.deepEqual(Object.keys(collectBody).sort(), ['job', 'merged', 'queued']);
  assert.equal(collectBody.merged, false);
  assert.equal(collectBody.queued, false);
  assert.equal(collectBody.job.type, 'manual');
  assert.equal(collectBody.job.status, 'running');
  assert.equal(provider.state.calls.length, 1);

  release();
  provider.state.gate = null;
  await service.whenIdle();

  const jobs = await fetch(base + '/api/intel/jobs?limit=5');
  assert.equal(jobs.status, 200);
  const jobsBody = await jobs.json();
  assert.equal(jobsBody.total, 1);
  assert.equal(jobsBody.items.length, 1);
  assert.equal(jobsBody.items[0].status, 'success');
  assert.equal(jobsBody.items[0].successCount, 1);

  const after = await fetch(base + '/api/intel/status');
  const afterBody = await after.json();
  assert.ok(afterBody.lastSuccessAt);
  assert.ok(afterBody.storage.totalJobs >= 1);
  assert.deepEqual(afterBody.sentimentDistribution, {
    bullish: 1, bearish: 1, neutral: 0, mixed: 0, total: 2, bullishRatio: 0.5, bearishRatio: 0.5,
  });
});

test('intel api: 全球信号雷达复用全局缓存并返回情感面板', async (t) => {
  const { base, provider } = await startApp(t);

  const radar = await fetch(base + '/api/intel/radar?limit=1');
  assert.equal(radar.status, 200);
  const body = await radar.json();
  assert.equal(body.query, 'global');
  assert.equal(body.queryType, 'global');
  assert.equal(body.total, 2);
  assert.equal(body.items.length, 1);
  assert.equal(body.metadata.cache, 'miss');
  assert.equal(body.sentimentSummary.counts.bullish, 1);
  assert.equal(body.sentimentSummary.counts.bearish, 1);
  assert.equal(provider.state.calls[0].query, 'global');

  const cached = await fetch(base + '/api/intel/radar?limit=2');
  assert.equal(cached.status, 200);
  const cachedBody = await cached.json();
  assert.equal(cachedBody.metadata.cache, 'hit');
  assert.equal(cachedBody.items.length, 2);
  assert.equal(provider.state.calls.length, 1);

  const badLimit = await fetch(base + '/api/intel/radar?limit=101');
  assert.equal(badLimit.status, 400);
  assert.equal((await badLimit.json()).error.code, 'INVALID_LIMIT');

  const badRefresh = await fetch(base + '/api/intel/radar?refresh=2');
  assert.equal(badRefresh.status, 400);
  assert.equal((await badRefresh.json()).error.code, 'INVALID_REFRESH');
});

test('intel api: 非法参数返回统一 400，禁用时 503', async (t) => {
  const { base } = await startApp(t);

  const badCategory = await fetch(base + '/api/intel?q=600519&category=bad');
  assert.equal(badCategory.status, 400);
  assert.equal((await badCategory.json()).error.code, 'INVALID_CATEGORY');

  const badLimit = await fetch(base + '/api/intel?q=600519&limit=101');
  assert.equal(badLimit.status, 400);
  assert.equal((await badLimit.json()).error.code, 'INVALID_LIMIT');

  const badRefresh = await fetch(base + '/api/intel?q=600519&refresh=2');
  assert.equal(badRefresh.status, 400);
  assert.equal((await badRefresh.json()).error.code, 'INVALID_REFRESH');

  const badSentiment = await fetch(base + '/api/intel?q=600519&sentiment=bad');
  assert.equal(badSentiment.status, 400);
  assert.equal((await badSentiment.json()).error.code, 'INVALID_SENTIMENT');

  const badFactor = await fetch(base + '/api/intel?q=600519&factor=bad');
  assert.equal(badFactor.status, 400);
  assert.equal((await badFactor.json()).error.code, 'INVALID_FACTOR');

  const badBody = await fetch(base + '/api/intel/collect', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(['600519']),
  });
  assert.equal(badBody.status, 400);
  assert.equal((await badBody.json()).error.code, 'INVALID_BODY');

  const badJobs = await fetch(base + '/api/intel/jobs?limit=abc');
  assert.equal(badJobs.status, 400);
  assert.equal((await badJobs.json()).error.code, 'INVALID_LIMIT');

  const disabledApp = createApp({ serveStatic: false, live: false, intel: false });
  const disabledServer = await new Promise((resolve) => {
    const listener = disabledApp.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const disabledBase = 'http://127.0.0.1:' + disabledServer.address().port;
  t.after(async () => {
    await new Promise((resolve) => {
      disabledServer.close(resolve);
      disabledServer.closeAllConnections?.();
    });
  });
  const disabled = await fetch(disabledBase + '/api/intel');
  assert.equal(disabled.status, 503);
  assert.equal((await disabled.json()).error.code, 'INTEL_DISABLED');
});
