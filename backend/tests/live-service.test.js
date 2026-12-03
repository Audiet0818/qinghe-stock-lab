import test from 'node:test';
import assert from 'node:assert/strict';

import { createLiveService } from '../live/index.js';
import { openStore } from '../live/store.js';
import { createFakeProvider, nextTick, tempDatabase } from './live-fixture.js';

function createContext(t, options = {}) {
  const clock = { current: Date.parse('2026-12-03T08:00:00.000Z') };
  const provider = options.provider ?? createFakeProvider();
  const database = options.database ?? tempDatabase();
  const service = createLiveService({
    provider,
    dbPath: database.file,
    now: () => clock.current,
    quoteTtlSeconds: 60,
    historyTtlSeconds: 21600,
    ...options.service,
  });
  t.after(async () => {
    await service.close();
    database.remove();
  });
  return { clock, provider, database, service };
}

test('service: 冷启动列表首次 miss，TTL 内 hit，过期再 miss', async (t) => {
  const { clock, provider, service } = createContext(t);

  const first = await service.listLiveStocks();
  assert.equal(first.metadata.cache, 'miss');
  assert.equal(first.total, 2);
  assert.equal(first.dataSource, 'tencent');
  assert.equal(first.asOf, '2026-12-03T16:14:33+08:00');
  assert.equal(first.items[0].symbol, '600519');
  assert.equal(first.items[0].price, 1485);
  assert.equal(first.items[0].changePercent, 0.22);
  assert.equal(provider.state.quoteCalls, 1);

  const second = await service.listLiveStocks();
  assert.equal(second.metadata.cache, 'hit');
  assert.equal(provider.state.quoteCalls, 1);

  const filtered = await service.listLiveStocks('平安');
  assert.equal(filtered.total, 1);
  assert.equal(filtered.items[0].symbol, '000001');

  clock.current += 61_000;
  const third = await service.listLiveStocks();
  assert.equal(third.metadata.cache, 'miss');
  assert.equal(provider.state.quoteCalls, 2);
});

test('service: 冷启动详情返回契约形状，区间截取并复用缓存', async (t) => {
  const { provider, service } = createContext(t);

  const detail = await service.getStockDetail('600519', '1W');
  assert.equal(detail.dataSource, 'tencent');
  assert.equal(detail.range, '1W');
  assert.equal(detail.asOf, '2026-12-03T16:14:33+08:00');
  assert.equal(detail.metadata.cache, 'miss');
  assert.equal(detail.metadata.provider, 'tencent');
  assert.equal(detail.historyMetadata.provider, 'tencent');
  assert.deepEqual(detail.history.at(-1), { date: '2026-12-03', close: 1485 });
  assert.equal(detail.history.length, 5);
  assert.deepEqual(Object.keys(detail.stock).sort(), [
    'change',
    'changePercent',
    'currency',
    'description',
    'exchange',
    'high',
    'low',
    'marketCap',
    'name',
    'open',
    'previousClose',
    'price',
    'sector',
    'symbol',
    'volume',
  ]);
  assert.equal(detail.stock.marketCap, 1856371000000);
  assert.deepEqual(provider.state.historyCalls, ['600519']);

  const month = await service.getStockDetail('600519', '1M');
  assert.equal(month.metadata.cache, 'hit');
  assert.equal(month.range, '1M');
  assert.equal(month.history.length, 22);
  assert.equal(provider.state.historyCalls.length, 1);
});

test('service: 非法区间 400，未知代码 404', async (t) => {
  const { service } = createContext(t);

  await assert.rejects(service.getStockDetail('600519', '2Y'), (error) => (
    error.code === 'INVALID_RANGE' && error.status === 400
  ));
  await assert.rejects(service.getStockDetail('999999', '1W'), (error) => (
    error.code === 'STOCK_NOT_FOUND' && error.status === 404
  ));
});

test('service: 手动刷新只合并已覆盖任务，未覆盖股票排队并最终全部落库', async (t) => {
  const { provider, service } = createContext(t);
  await service.getStockDetail('600519', '1W');
  const quoteBefore = provider.state.quoteCalls;
  assert.equal(provider.state.historyCalls.length, 1);

  const release = provider.holdNext();
  const first = service.requestRefresh({ symbols: ['600519'] });
  assert.equal(first.merged, false);
  assert.equal(first.queued, false);
  assert.equal(first.job.status, 'running');
  assert.equal(first.job.type, 'manual');
  assert.deepEqual(first.job.requestedSymbols, ['600519']);

  // 当前 manual 已覆盖 600519 且强制日线，可直接合并，不产生新任务。
  const same = service.requestRefresh({ symbols: ['600519'] });
  assert.equal(same.merged, true);
  assert.equal(same.queued, false);
  assert.equal(same.job.id, first.job.id);

  // 未覆盖的 000001 不能被吞掉：进入唯一待执行队列，立即返回 queued 任务。
  const second = service.requestRefresh({ symbols: ['000001'] });
  assert.equal(second.merged, false);
  assert.equal(second.queued, true);
  assert.equal(second.job.status, 'queued');
  assert.equal(second.job.type, 'manual');
  assert.notEqual(second.job.id, first.job.id);
  assert.deepEqual(second.job.requestedSymbols, ['000001']);

  const third = service.requestRefresh({ symbols: ['000001'] });
  assert.equal(third.merged, true);
  assert.equal(third.queued, true);
  assert.equal(third.job.id, second.job.id);

  release();
  const finished = await first.promise;
  assert.equal(finished.status, 'success');
  assert.equal(finished.quoteCount, 1);
  assert.equal(finished.historyCount, 320);
  assert.equal(finished.failureCount, 0);
  await service.whenIdle();

  const queuedDone = service.store.getJob(second.job.id);
  assert.equal(queuedDone.status, 'success');
  assert.equal(queuedDone.type, 'manual');
  assert.deepEqual(queuedDone.requestedSymbols, ['000001']);
  assert.equal(queuedDone.quoteCount, 1);
  assert.equal(queuedDone.historyCount, 320);
  assert.equal(queuedDone.successCount, 1);
  assert.equal(queuedDone.failureCount, 0);
  assert.equal(service.store.countQuotes(), 2);
  assert.equal(service.store.countHistoryPoints(), 640);
  assert.equal(provider.state.quoteCalls, quoteBefore + 2);
  // 冷启动详情 1 个 on-demand + 两个手动任务。
  assert.equal(service.listJobs().total, 3);
  assert.equal(service.store.countJobsByType('manual'), 2);
});

test('service: 单股 on-demand 占用时全量手动刷新入队，释放后补齐所有股票', async (t) => {
  const { provider, service } = createContext(t);
  const release = provider.holdNext();
  const detail = service.getStockDetail('600519', '1W');
  await nextTick();

  // 当前 on-demand 只覆盖 600519，全量手动刷新必须排队而不是被吞掉或并发执行。
  const manual = service.requestRefresh({});
  assert.equal(manual.queued, true);
  assert.equal(manual.job.status, 'queued');
  assert.equal(manual.job.type, 'manual');
  assert.deepEqual(manual.job.requestedSymbols, ['600519', '000001']);

  const repeated = service.requestRefresh({});
  assert.equal(repeated.merged, true);
  assert.equal(repeated.job.id, manual.job.id);

  release();
  await detail;
  await service.whenIdle();

  const done = service.store.getJob(manual.job.id);
  assert.equal(done.status, 'success');
  assert.equal(done.type, 'manual');
  assert.equal(done.successCount, 2);
  assert.equal(done.failureCount, 0);
  assert.equal(done.quoteCount, 2);
  assert.equal(done.historyCount, 640);
  assert.equal(service.store.countQuotes(), 2);
  // 手动 forceHistory 重新抓取了 600519（historyCalls 有重复），但同日 upsert 去重，点数仍为两支各 320。
  assert.equal(service.store.countHistoryPoints(), 640);
  assert.equal(provider.state.quoteCalls, 2);
  assert.deepEqual(provider.state.historyCalls, ['600519', '600519', '000001']);
  assert.equal(service.listJobs().total, 2);
  assert.equal(service.listJobs().items.some((job) => job.status === 'running' || job.status === 'queued'), false);
});

test('service: 批量报价缺少单支时按股票负缓存，列表保持 502 且不重复请求', async (t) => {
  const provider = createFakeProvider({ omitQuotes: ['000001'] });
  const { service } = createContext(t, { provider });

  for (let attempt = 0; attempt < 3; attempt += 1) {
    await assert.rejects(service.listLiveStocks(), (error) => (
      error.code === 'LIVE_UPSTREAM_UNAVAILABLE' && error.status === 502
    ));
  }
  assert.equal(provider.state.quoteCalls, 1);
  const jobs = service.listJobs();
  assert.equal(jobs.total, 1);
  assert.equal(jobs.items[0].type, 'on-demand');
  assert.equal(jobs.items[0].status, 'partial');
  assert.deepEqual(jobs.items[0].requestedSymbols, ['600519', '000001']);
  assert.equal(jobs.items[0].failureCount, 1);

  // 负缓存只针对缺失的 000001，不能连坐已有报价的 600519。
  const detail = await service.getStockDetail('600519', '1W');
  assert.equal(detail.stock.symbol, '600519');
  assert.equal(detail.stock.price, 1485);
  const quoteCalls = provider.state.quoteCalls;
  const historyCalls = provider.state.historyCalls.length;
  await assert.rejects(service.getStockDetail('000001', '1W'), (error) => (
    error.code === 'LIVE_UPSTREAM_UNAVAILABLE' && error.status === 502
  ));
  assert.equal(provider.state.quoteCalls, quoteCalls);
  assert.equal(provider.state.historyCalls.length, historyCalls);
  assert.equal(service.listJobs().total, 2);
});

test('service: close 将待执行队列标记失败，不再启动新任务', async (t) => {
  const database = tempDatabase();
  const provider = createFakeProvider();
  const service = createLiveService({
    provider,
    dbPath: database.file,
    now: () => Date.parse('2026-12-03T08:00:00.000Z'),
    quoteTtlSeconds: 60,
    historyTtlSeconds: 21600,
  });
  const release = provider.holdNext();
  const first = service.requestRefresh({ symbols: ['600519'] });
  const queued = service.requestRefresh({ symbols: ['000001'] });
  assert.equal(queued.queued, true);
  assert.equal(queued.job.status, 'queued');

  const closing = service.close();
  release();
  await closing;

  const reopened = openStore({ file: database.file });
  try {
    assert.equal(reopened.getJob(first.job.id).status, 'success');
    const abandoned = reopened.getJob(queued.job.id);
    assert.equal(abandoned.status, 'failed');
    assert.equal(abandoned.failureCount, 1);
    assert.match(abandoned.error, /PROCESS_SHUTDOWN/);
    assert.equal(reopened.countQuotes(), 1);
    assert.equal(reopened.countHistoryPoints(), 320);
  } finally {
    reopened.close();
    database.remove();
  }
  assert.equal(provider.state.historyCalls.includes('000001'), false);
});

test('service: 启动预热只补缺失日线，不重复采集未过期日线', async (t) => {
  const { provider, service } = createContext(t);
  await service.getStockDetail('600519', '1W');
  await service.listLiveStocks();
  const quotesBefore = provider.state.quoteCalls;
  const historiesBefore = provider.state.historyCalls.length;

  const warmup = service.prewarm();
  assert.equal(warmup.merged, false);
  const finished = await warmup.promise;
  assert.equal(finished.status, 'success');
  assert.equal(finished.type, 'startup');
  assert.equal(provider.state.quoteCalls, quotesBefore + 1);
  assert.deepEqual(provider.state.historyCalls.slice(historiesBefore), ['000001']);
});

test('service: 同股并发详情只采集一次，后到请求记为 hit', async (t) => {
  const { provider, service } = createContext(t);
  const release = provider.holdNext();
  const first = service.getStockDetail('600519', '1W');
  const second = service.getStockDetail('600519', '1W');
  release();

  const [a, b] = await Promise.all([first, second]);
  assert.equal(provider.state.quoteCalls, 1);
  assert.equal(provider.state.historyCalls.length, 1);
  assert.equal(a.metadata.cache, 'miss');
  assert.equal(b.metadata.cache, 'hit');
});

test('service: 无缓存时上游失败 502，失败缓存抑制重试', async (t) => {
  const { provider, service } = createContext(t);
  provider.failQuotes(Object.assign(new Error('网络不可达'), { code: 'PROVIDER_NETWORK_ERROR' }));

  await assert.rejects(service.getStockDetail('600519', '1W'), (error) => (
    error.code === 'LIVE_UPSTREAM_UNAVAILABLE' && error.status === 502
  ));
  const quoteCalls = provider.state.quoteCalls;
  const historyCalls = provider.state.historyCalls.length;
  await assert.rejects(service.listLiveStocks(), (error) => (
    error.code === 'LIVE_UPSTREAM_UNAVAILABLE' && error.status === 502
  ));
  assert.equal(provider.state.quoteCalls, quoteCalls);
  assert.equal(provider.state.historyCalls.length, historyCalls);
});

test('service: 有旧缓存时上游失败返回 stale 而不是报错', async (t) => {
  const { clock, provider, service } = createContext(t);
  await service.getStockDetail('600519', '1W');
  provider.failQuotes(new Error('boom'));
  clock.current += 7 * 60 * 60 * 1000;

  const detail = await service.getStockDetail('600519', '1W');
  assert.equal(detail.metadata.cache, 'stale');
  assert.equal(detail.stock.price, 1485);
  assert.equal(detail.history.length, 5);
});

test('service: SQLite 重启后直接命中缓存，不再请求上游', async (t) => {
  const database = tempDatabase();
  const clock = { current: Date.parse('2026-12-03T08:00:00.000Z') };
  const providerOne = createFakeProvider();
  const serviceOne = createLiveService({
    provider: providerOne,
    dbPath: database.file,
    now: () => clock.current,
    quoteTtlSeconds: 60,
    historyTtlSeconds: 21600,
  });
  try {
    await serviceOne.getStockDetail('600519', '1M');
  } finally {
    await serviceOne.close();
  }

  const providerTwo = createFakeProvider();
  const serviceTwo = createLiveService({
    provider: providerTwo,
    dbPath: database.file,
    now: () => clock.current,
    quoteTtlSeconds: 60,
    historyTtlSeconds: 21600,
  });
  try {
    const detail = await serviceTwo.getStockDetail('600519', '1M');
    assert.equal(detail.metadata.cache, 'hit');
    assert.equal(detail.stock.price, 1485);
    assert.equal(detail.history.length, 22);
    assert.equal(providerTwo.state.quoteCalls, 0);
    assert.equal(providerTwo.state.historyCalls.length, 0);
  } finally {
    await serviceTwo.close();
    database.remove();
  }
});

test('service: 启动时把遗留 running 任务标记失败，新任务不受影响', async (t) => {
  const database = tempDatabase();
  // 直接写一条上次进程遗留的 running 行，模拟硬中断。
  const legacy = openStore({ file: database.file });
  legacy.createJob({
    id: 'job-leftover',
    type: 'manual',
    status: 'running',
    startedAt: '2026-12-03T08:00:00.000Z',
    requestedSymbols: ['600519'],
  });
  legacy.createJob({
    id: 'job-leftover-queued',
    type: 'manual',
    status: 'queued',
    startedAt: '2026-12-03T08:00:01.000Z',
    requestedSymbols: ['000001'],
  });
  legacy.close();

  const providerTwo = createFakeProvider();
  const serviceTwo = createLiveService({
    provider: providerTwo,
    dbPath: database.file,
    now: () => Date.parse('2026-12-03T09:00:00.000Z'),
  });
  t.after(async () => {
    await serviceTwo.close();
    database.remove();
  });

  const jobs = serviceTwo.listJobs();
  assert.equal(jobs.total, 2);
  for (const job of jobs.items) {
    assert.equal(job.type, 'manual');
    assert.equal(job.status, 'failed');
    assert.match(job.error, /PROCESS_RESTART/);
    assert.ok(job.finishedAt);
  }

  const refresh = serviceTwo.requestRefresh({ symbols: ['000001'] });
  const finished = await refresh.promise;
  assert.equal(finished.status, 'success');
  assert.equal(finished.successCount, 1);
  assert.equal(finished.failureCount, 0);
  assert.equal(serviceTwo.listJobs().total, 3);
});

test('service: close 清理定时器并等待在途任务', async (t) => {
  const { provider, service } = createContext(t);
  service.startScheduler();
  const status = service.getStatus();
  assert.equal(status.scheduler.enabled, true);
  assert.equal(status.scheduler.intervalSeconds, 300);
  assert.ok(status.scheduler.nextRunAt);

  const release = provider.holdNext();
  service.requestRefresh({ symbols: ['600519'] });
  const closing = service.close();
  let settled = false;
  closing.then(() => { settled = true; });
  await nextTick(20);
  assert.equal(settled, false);
  assert.equal(service.getStatus().scheduler.enabled, false);

  release();
  await closing;
  assert.equal(service.isClosed(), true);
  await assert.rejects(service.listLiveStocks(), (error) => error.code === 'LIVE_CLOSED');
});

test('service: scheduler.enabled 只反映启用状态，排队与执行分开报告', async (t) => {
  const { provider, service } = createContext(t);
  service.startScheduler();
  assert.equal(service.getStatus().scheduler.enabled, true);

  const release = provider.holdNext();
  const running = service.requestRefresh({ symbols: ['600519'] });
  const activeStatus = service.getStatus().scheduler;
  assert.equal(activeStatus.enabled, true);
  assert.equal(activeStatus.isRunning, true);
  assert.equal(activeStatus.queued, false);

  const queued = service.requestRefresh({ symbols: ['000001'] });
  assert.equal(queued.queued, true);
  assert.equal(service.getStatus().scheduler.queued, true);

  service.stopScheduler();
  const stopped = service.getStatus().scheduler;
  assert.equal(stopped.enabled, false);
  assert.equal(stopped.nextRunAt, null);

  release();
  await running.promise;
  await service.whenIdle();
});
