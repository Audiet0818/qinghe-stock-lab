import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { openIntelStore } from '../intel/store.js';

function tempDatabase() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qinghe-intel-store-'));
  const file = path.join(dir, 'intel.sqlite');
  return {
    dir,
    file,
    remove() {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    },
  };
}

function item(overrides = {}) {
  return {
    title: '贵州茅台：2026年第一次临时股东大会决议公告',
    rawTitle: '<em>贵州茅台</em>：2026年第一次临时股东大会决议公告',
    summary: '会议审议通过董事会换届议案',
    rawSummary: '会议审议通过董事会换届议案',
    source: 'cninfo_ann',
    sourceName: '巨潮资讯',
    category: 'announcement',
    symbol: '600519',
    stockName: '贵州茅台',
    publishedAt: '2026-12-02T18:00:00+08:00',
    rawPublishedAt: '2026-12-02 18:00:00',
    relevanceScore: 88,
    heatScore: 92,
    cleaningRules: ['strip_html'],
    sentiment: {
      score: 0,
      label: 'neutral',
      confidence: 40,
      intensity: 'low',
      factors: [],
      entities: [],
      signals: [],
      transmission: [],
    },
    dedupeKey: 'dedupe-600519-001',
    ...overrides,
  };
}

test('intel store: 去重合并 query_keys 与 merged_sources，按查询过滤', (t) => {
  const database = tempDatabase();
  const store = openIntelStore({ file: database.file });
  t.after(() => {
    store.close();
    database.remove();
  });

  const written = store.upsertItems([
    item({
      id: 'item-1',
      dedupeKey: 'dedupe-600519-001',
      source: 'eastmoney_news',
      sourceName: '东方财富',
      category: 'news',
      mergedSources: ['eastmoney_news'],
    }),
  ], { queryKey: 'symbol:600519', fetchedAt: '2026-12-02T10:00:00.000Z' });
  assert.equal(written, 1);

  const merged = store.upsertItems([
    item({
      id: 'item-2',
      dedupeKey: 'dedupe-600519-001',
      source: 'cninfo_ann',
      sourceName: '巨潮资讯',
      category: 'announcement',
      mergedSources: ['cninfo_ann'],
    }),
  ], { queryKey: 'keyword:贵州茅台', fetchedAt: '2026-12-02T10:01:00.000Z' });
  assert.equal(merged, 1);

  const rows = store.queryItems({ query: 'symbol:600519' });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 'item-1');
  assert.equal(rows[0].source, 'cninfo_ann');
  assert.deepEqual(rows[0].mergedSources.sort(), ['cninfo_ann', 'eastmoney_news']);
  assert.equal(store.queryItems({ query: 'keyword:贵州茅台' }).length, 1);
  assert.equal(store.queryItems({ query: 'keyword:不存在' }).length, 0);
  assert.equal(store.countItems({ query: 'symbol:600519' }), 1);
  assert.deepEqual(store.countByCategory({ query: 'symbol:600519' }), {
    news: 0,
    announcement: 1,
    report: 0,
    flash: 0,
    social: 0,
  });
});

test('intel store: 分类过滤、排序和 limit 生效', (t) => {
  const database = tempDatabase();
  const store = openIntelStore({ file: database.file });
  t.after(() => {
    store.close();
    database.remove();
  });

  store.upsertItems([
    item({ id: 'news-1', dedupeKey: 'n1', category: 'news', heatScore: 30, relevanceScore: 20, title: '新闻一', publishedAt: '2026-12-03T09:00:00+08:00' }),
    item({ id: 'news-2', dedupeKey: 'n2', category: 'news', heatScore: 90, relevanceScore: 40, title: '新闻二' }),
    item({ id: 'report-1', dedupeKey: 'r1', category: 'report', heatScore: 60, relevanceScore: 95, title: '研报一' }),
  ], { queryKey: 'keyword:测试', fetchedAt: '2026-12-02T10:00:00.000Z' });

  assert.deepEqual(store.queryItems({ query: 'keyword:测试', sort: 'heat' }).map((row) => row.id), [
    'news-2',
    'report-1',
    'news-1',
  ]);
  assert.deepEqual(store.queryItems({ query: 'keyword:测试', sort: 'relevance' }).map((row) => row.id), [
    'report-1',
    'news-2',
    'news-1',
  ]);
  assert.deepEqual(
    store.queryItems({ query: 'keyword:测试', category: 'news', sort: 'time', limit: 1 }).map((row) => row.id),
    ['news-1'],
  );
  assert.equal(store.countItems({ query: 'keyword:测试', category: 'news' }), 2);
});

test('intel store: 查询缓存与采集任务可持久化，重启后恢复中断任务', (t) => {
  const database = tempDatabase();
  let store = openIntelStore({ file: database.file });

  store.saveQueryCache({
    queryKey: 'symbol:600519',
    query: '600519',
    queryType: 'symbol',
    symbol: '600519',
    stockName: '贵州茅台',
    fetchedAt: '2026-12-02T10:00:00.000Z',
    sourcesStatus: [{ id: 'eastmoney_news', ok: true, count: 1 }],
    stats: { rawCount: 1, cleanedCount: 1, dedupedCount: 0, storedCount: 1, byCategory: { news: 1, announcement: 0, report: 0 } },
  });
  const running = store.createJob({
    id: 'job-running',
    type: 'manual',
    status: 'running',
    startedAt: '2026-12-02T10:00:00.000Z',
    query: '600519',
    symbols: ['600519'],
  });
  assert.equal(running.status, 'running');
  store.upsertItems([item()], { queryKey: 'symbol:600519', fetchedAt: '2026-12-02T10:00:00.000Z' });
  store.close();

  store = openIntelStore({ file: database.file });
  t.after(() => {
    store.close();
    database.remove();
  });

  const cache = store.getQueryCache('symbol:600519');
  assert.equal(cache.stockName, '贵州茅台');
  assert.equal(cache.stats.storedCount, 1);
  assert.deepEqual(cache.sourcesStatus, [{ id: 'eastmoney_news', ok: true, count: 1 }]);
  assert.equal(store.countItems({ query: 'symbol:600519' }), 1);
  assert.equal(store.getJob('job-running').status, 'running');

  const recovered = store.recoverInterruptedJobs({ finishedAt: '2026-12-02T11:00:00.000Z' });
  assert.equal(recovered, 1);
  const job = store.getJob('job-running');
  assert.equal(job.status, 'failed');
  assert.equal(job.finishedAt, '2026-12-02T11:00:00.000Z');
  assert.match(job.error, /PROCESS_RESTART/);
  assert.equal(store.listJobs({ limit: 10 }).length, 1);
  assert.equal(store.getStorageStats().totalJobs, 1);
});

test('intel store: 情感字段持久化、过滤、因子筛选与绝对值排序', (t) => {
  const database = tempDatabase();
  const store = openIntelStore({ file: database.file });
  t.after(() => {
    store.close();
    database.remove();
  });

  const sentiment = (overrides) => ({
    score: 0,
    label: 'neutral',
    confidence: 50,
    intensity: 'medium',
    factors: [],
    entities: [],
    signals: [],
    transmission: [],
    ...overrides,
  });

  store.upsertItems([
    item({
      id: 'bullish-1',
      dedupeKey: 'sentiment-bullish',
      category: 'news',
      title: '降息预期升温，北向资金净流入',
      heatScore: 10,
      publishedAt: '2026-12-04T10:00:00+08:00',
      sentiment: sentiment({
        score: 55,
        label: 'bullish',
        confidence: 82,
        intensity: 'high',
        factors: ['macro_policy', 'industry_event'],
        entities: ['美联储'],
        signals: [{ term: '降息', polarity: 'bullish', weight: 18, factor: 'macro_policy', negated: false }],
        transmission: [{ trigger: '央行/宏观流动性变化', sectors: ['银行'], symbols: ['000001'], direction: 'bullish', impact: '流动性改善' }],
      }),
    }),
    item({
      id: 'bearish-1',
      dedupeKey: 'sentiment-bearish',
      category: 'flash',
      title: '关税消息扰动，出口链承压',
      heatScore: 80,
      publishedAt: '2026-12-03T10:00:00+08:00',
      sentiment: sentiment({
        score: -45,
        label: 'bearish',
        confidence: 75,
        factors: ['geopolitics'],
        entities: ['白宫'],
      }),
    }),
    item({
      id: 'mixed-1',
      dedupeKey: 'sentiment-mixed',
      category: 'social',
      title: '股吧多空分歧加大',
      heatScore: 50,
      publishedAt: '2026-12-02T10:00:00+08:00',
      sentiment: sentiment({
        score: 0,
        label: 'mixed',
        intensity: 'low',
        factors: ['social_sentiment'],
      }),
    }),
  ], { queryKey: 'keyword:情绪', fetchedAt: '2026-12-04T10:00:00.000Z' });

  assert.deepEqual(
    store.queryItems({ query: 'keyword:情绪', sort: 'sentiment_abs' }).map((row) => row.id),
    ['bullish-1', 'bearish-1', 'mixed-1'],
  );
  assert.deepEqual(
    store.queryItems({ query: 'keyword:情绪', sentiment: 'bullish' }).map((row) => row.id),
    ['bullish-1'],
  );
  assert.deepEqual(
    store.queryItems({ query: 'keyword:情绪', factor: 'macro_policy' }).map((row) => row.id),
    ['bullish-1'],
  );
  assert.deepEqual(
    store.queryItems({ query: 'keyword:情绪', category: 'flash' }).map((row) => row.id),
    ['bearish-1'],
  );
  assert.equal(store.countItems({ query: 'keyword:情绪', sentiment: 'bearish' }), 1);

  const persisted = store.queryItems({ query: 'keyword:情绪', sentiment: 'bullish' })[0];
  assert.equal(persisted.sentiment.score, 55);
  assert.equal(persisted.sentiment.label, 'bullish');
  assert.equal(persisted.sentiment.confidence, 82);
  assert.equal(persisted.sentiment.intensity, 'high');
  assert.deepEqual(persisted.sentiment.factors, ['macro_policy', 'industry_event']);
  assert.equal(persisted.sentiment.signals[0].term, '降息');
  assert.equal(persisted.sentiment.transmission[0].direction, 'bullish');

  assert.deepEqual(store.countByCategory({ query: 'keyword:情绪' }), {
    news: 1,
    announcement: 0,
    report: 0,
    flash: 1,
    social: 1,
  });
  assert.deepEqual(store.countSentimentDistribution({ query: 'keyword:情绪' }), {
    bullish: 1,
    bearish: 1,
    neutral: 0,
    mixed: 1,
    total: 3,
    bullishRatio: 0.3333,
    bearishRatio: 0.3333,
  });
  assert.deepEqual(store.getStorageStats().sentimentDistribution, {
    bullish: 1,
    bearish: 1,
    neutral: 0,
    mixed: 1,
    total: 3,
    bullishRatio: 0.3333,
    bearishRatio: 0.3333,
  });
});

test('intel store: 旧 schema 平滑迁移，历史行使用中性情感', (t) => {
  const database = tempDatabase();
  const legacy = new DatabaseSync(database.file);
  legacy.exec(String.raw`
    CREATE TABLE intel_items (
      id TEXT PRIMARY KEY, dedupe_key TEXT NOT NULL UNIQUE, external_id TEXT, source TEXT NOT NULL,
      source_name TEXT, category TEXT NOT NULL, symbol TEXT, stock_name TEXT, title TEXT NOT NULL,
      summary TEXT, raw_title TEXT, raw_summary TEXT, published_at TEXT, raw_published_at TEXT,
      url TEXT, media_name TEXT, author TEXT, rating TEXT,
      cleaning_rules TEXT NOT NULL DEFAULT '[]', merged_sources TEXT NOT NULL DEFAULT '[]',
      query_keys TEXT NOT NULL DEFAULT '[]', relevance_score REAL NOT NULL DEFAULT 0,
      heat_score REAL NOT NULL DEFAULT 0, fetched_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    )
  `);
  legacy.prepare(String.raw`
    INSERT INTO intel_items
      (id, dedupe_key, source, source_name, category, title, query_keys, fetched_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'legacy-1', 'legacy-dedupe', 'eastmoney_news', '东方财富', 'news', '历史新闻', '["keyword:legacy"]',
    '2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z',
  );
  legacy.close();

  const store = openIntelStore({ file: database.file });
  t.after(() => {
    store.close();
    database.remove();
  });

  const rows = store.queryItems({ query: 'keyword:legacy' });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].sentiment.label, 'neutral');
  assert.equal(rows[0].sentiment.score, 0);
  assert.deepEqual(rows[0].sentiment.factors, []);
  assert.equal(store.countSentimentDistribution({ query: 'keyword:legacy' }).neutral, 1);

  store.upsertItems([item({
    id: 'legacy-2',
    dedupeKey: 'legacy-dedupe-2',
    category: 'flash',
    title: '迁移后的利好快讯',
    sentiment: {
      score: 30, label: 'bullish', confidence: 60, intensity: 'medium',
      factors: ['industry_event'], entities: [], signals: [], transmission: [],
    },
  })], { queryKey: 'keyword:legacy', fetchedAt: '2026-12-02T10:00:00.000Z' });

  assert.deepEqual(store.countSentimentDistribution({ query: 'keyword:legacy' }), {
    bullish: 1,
    bearish: 0,
    neutral: 1,
    mixed: 0,
    total: 2,
    bullishRatio: 0.5,
    bearishRatio: 0,
  });

  const probe = new DatabaseSync(database.file);
  const columns = new Set(probe.prepare('PRAGMA table_info(intel_items)').all().map((row) => row.name));
  probe.close();
  for (const name of ['sentiment_json', 'sentiment_score', 'sentiment_label', 'factors_json']) {
    assert.equal(columns.has(name), true, name);
  }
});

test('intel store: :memory: 可用且关闭幂等', () => {
  const store = openIntelStore({ file: ':memory:' });
  assert.equal(store.persistent, false);
  store.upsertItems([item({ dedupeKey: 'memory-1' })], { queryKey: 'all', fetchedAt: '2026-12-02T10:00:00.000Z' });
  assert.equal(store.countItems({ query: 'all' }), 1);
  store.close();
  store.close();
  assert.equal(store.isClosed, true);
});
