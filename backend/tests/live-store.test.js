import test from 'node:test';
import assert from 'node:assert/strict';

import { openStore } from '../live/store.js';
import { tempDatabase } from './live-fixture.js';

function quoteRow(overrides = {}) {
  return {
    symbol: '600519',
    name: '贵州茅台',
    exchange: 'SSE',
    sector: '白酒',
    currency: 'CNY',
    price: 1485,
    previousClose: 1481.78,
    open: 1477.02,
    high: 1485,
    low: 1466,
    volume: 2983400,
    marketCap: 1856371000000,
    change: 3.22,
    changePercent: 0.22,
    description: '贵州茅台酒股份有限公司',
    asOf: '2026-12-03T16:14:33+08:00',
    fetchedAt: '2026-12-03T08:15:00.000Z',
    provider: 'tencent',
    ...overrides,
  };
}

function point(date, close) {
  return { date, close };
}

test('store: 报价 upsert 去重，null 字段原样保留', (t) => {
  const db = tempDatabase();
  const store = openStore({ file: db.file });
  t.after(() => {
    store.close();
    db.remove();
  });

  store.upsertQuotes([quoteRow()]);
  store.upsertQuotes([quoteRow({ price: null, marketCap: null, asOf: null })]);

  assert.equal(store.countQuotes(), 1);
  const row = store.getQuote('600519');
  assert.equal(row.price, null);
  assert.equal(row.marketCap, null);
  assert.equal(row.asOf, null);
  assert.equal(row.name, '贵州茅台');
  assert.equal(row.provider, 'tencent');
});

test('store: 日线 upsert 去重、按上限裁剪、过滤非法行', (t) => {
  const db = tempDatabase();
  const store = openStore({ file: db.file, maxHistoryPoints: 3 });
  t.after(() => {
    store.close();
    db.remove();
  });

  store.upsertHistory('600519', [
    point('2026-11-27', 1401),
    point('2026-11-30', 1402),
    point('2026-12-01', 1403),
    point('2026-12-02', 1404),
    point('2026-12-03', 1405),
  ], { asOf: '2026-12-03', fetchedAt: '2026-12-03T08:20:00.000Z', provider: 'tencent' });

  const snapshot = store.getHistory('600519');
  assert.deepEqual(snapshot.points.map((item) => item.date), [
    '2026-12-01',
    '2026-12-02',
    '2026-12-03',
  ]);
  assert.equal(snapshot.asOf, '2026-12-03');
  assert.equal(snapshot.provider, 'tencent');

  store.upsertHistory('600519', [
    point('2026-02-30', 1),
    point('2026-12-04', 0),
    point('not-a-date', 9),
    point('2026-12-04', 1406),
  ], { asOf: null, fetchedAt: '2026-12-04T08:00:00.000Z' });

  const after = store.getHistory('600519');
  assert.deepEqual(after.points.map((item) => item.date), [
    '2026-12-02',
    '2026-12-03',
    '2026-12-04',
  ]);
  assert.equal(after.points.at(-1).close, 1406);
  assert.equal(store.countHistoryPoints(), 3);
});

test('store: 任务行生命周期与倒序列表', (t) => {
  const db = tempDatabase();
  const store = openStore({ file: db.file });
  t.after(() => {
    store.close();
    db.remove();
  });

  store.createJob({
    id: 'job-a',
    type: 'manual',
    status: 'running',
    startedAt: '2026-12-03T08:00:00.000Z',
    requestedSymbols: ['600519', '000001'],
  });
  store.createJob({
    id: 'job-b',
    type: 'scheduled',
    status: 'running',
    startedAt: '2026-12-03T08:05:00.000Z',
    requestedSymbols: ['600519'],
  });
  const finished = store.finishJob({
    id: 'job-b',
    status: 'partial',
    finishedAt: '2026-12-03T08:05:01.000Z',
    successCount: 1,
    failureCount: 1,
    quoteCount: 1,
    historyCount: 320,
    durationMs: 1000,
    error: 'PROVIDER_TIMEOUT: 上游请求超过 8000ms',
  });

  assert.equal(finished.status, 'partial');
  assert.equal(finished.durationMs, 1000);
  assert.match(finished.error, /PROVIDER_TIMEOUT/);
  assert.equal(store.countJobs(), 2);
  const list = store.listJobs({ limit: 10 });
  assert.deepEqual(list.map((job) => job.id), ['job-b', 'job-a']);
  assert.deepEqual(list[1].requestedSymbols, ['600519', '000001']);
  assert.equal(store.countJobsByType('manual'), 1);
  assert.equal(store.getJob('missing'), null);
});

test('store: 文件库重启后报价与日线仍在', (t) => {
  const db = tempDatabase();
  const first = openStore({ file: db.file });
  first.upsertQuotes([quoteRow()]);
  first.upsertHistory('600519', [point('2026-12-02', 1481.78), point('2026-12-03', 1485)], {
    asOf: '2026-12-03',
    fetchedAt: '2026-12-03T08:20:00.000Z',
    provider: 'tencent',
  });
  first.setState('lastSuccessAt', '2026-12-03T08:20:01.000Z');
  first.close();

  const second = openStore({ file: db.file });
  t.after(() => {
    second.close();
    db.remove();
  });

  assert.equal(second.countQuotes(), 1);
  assert.equal(second.countHistoryPoints(), 2);
  assert.equal(second.getQuote('600519').price, 1485);
  assert.equal(second.getHistory('600519').points.at(-1).close, 1485);
  assert.equal(second.getState('lastSuccessAt'), '2026-12-03T08:20:01.000Z');
});
