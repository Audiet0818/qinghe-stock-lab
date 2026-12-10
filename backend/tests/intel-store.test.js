import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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

test('intel store: :memory: 可用且关闭幂等', () => {
  const store = openIntelStore({ file: ':memory:' });
  assert.equal(store.persistent, false);
  store.upsertItems([item({ dedupeKey: 'memory-1' })], { queryKey: 'all', fetchedAt: '2026-12-02T10:00:00.000Z' });
  assert.equal(store.countItems({ query: 'all' }), 1);
  store.close();
  store.close();
  assert.equal(store.isClosed, true);
});
