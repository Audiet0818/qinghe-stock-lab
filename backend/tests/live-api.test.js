import test from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../app.js';
import { startTestServer } from './helpers.js';
import { createFakeProvider, nextTick, tempDatabase } from './live-fixture.js';

async function setupApp(t, options = {}) {
  const database = tempDatabase();
  const provider = options.provider ?? createFakeProvider();
  const app = createApp({
    serveStatic: false,
    liveProvider: provider,
    liveDbPath: database.file,
    liveOptions: { quoteTtlSeconds: 60, historyTtlSeconds: 21600 },
    ...options.app,
  });
  const server = await startTestServer(app);
  t.after(async () => {
    await app.locals.liveApi.close();
    await server.close();
    database.remove();
  });
  return { app, server, provider, database };
}

async function waitForJob(app, id) {
  const service = await app.locals.liveApi.getService();
  for (let index = 0; index < 200; index += 1) {
    const job = service.store.getJob(id);
    if (job && job.status !== 'running' && job.status !== 'queued') {
      return job;
    }
    await nextTick(10);
  }
  throw new Error('任务未在预期时间内完成：' + id);
}

function postJson(body) {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  };
}

test('api: 缺省 demo 行为与旧契约一致，live 服务不加载', async (t) => {
  const { app, server } = await setupApp(t);

  const health = await server.request('/api/health');
  assert.equal(health.response.status, 200);
  assert.equal(health.body.dataSource, 'mock');
  assert.equal(health.body.asOf, '2026-12-02T15:00:00+08:00');
  assert.equal(health.body.metadata, undefined);

  const list = await server.request('/api/stocks');
  assert.equal(list.body.total, 12);
  assert.equal(list.body.dataSource, 'mock');

  const detail = await server.request('/api/stocks/600519?range=1W');
  assert.equal(detail.response.status, 200);
  assert.equal(detail.body.stock.symbol, '600519');
  assert.equal(detail.body.history.length, 5);
  assert.equal(app.locals.liveApi.enabled, true);
  assert.equal((await app.locals.liveApi.getService()).config.dbPath.endsWith('qinghe.sqlite'), true);
});

test('api: 非法 mode 在三个读接口都返回 400', async (t) => {
  const { server } = await setupApp(t);
  for (const path of ['/api/health?mode=x', '/api/stocks?mode=x', '/api/stocks/600519?mode=x']) {
    const result = await server.request(path);
    assert.equal(result.response.status, 400, path);
    assert.equal(result.body.error.code, 'INVALID_MODE', path);
  }
});

test('api: 状态与任务列表初始为空，POST 刷新返回 202 并走完整生命周期', async (t) => {
  const { app, server } = await setupApp(t);

  const status = await server.request('/api/data/status');
  assert.equal(status.response.status, 200);
  assert.equal(status.body.provider.id, 'tencent');
  assert.equal(status.body.storage.engine, 'SQLite');
  assert.equal(status.body.storage.persistent, true);
  assert.equal(status.body.storage.stocks, 2);
  assert.equal(status.body.storage.quotes, 0);
  assert.equal(status.body.storage.historyPoints, 0);
  assert.equal(status.body.storage.jobs, 0);
  assert.equal(status.body.cache.quoteTtlSeconds, 60);
  assert.equal(status.body.cache.historyTtlSeconds, 21600);
  assert.equal(status.body.cache.hitRate, 0);
  assert.equal(status.body.scheduler.enabled, false);
  assert.equal(status.body.scheduler.isRunning, false);
  assert.equal(status.body.lastSuccessAt, null);

  const jobsBefore = await server.request('/api/data/jobs');
  assert.deepEqual(jobsBefore.body, { items: [], total: 0 });

  const refresh = await server.request('/api/data/refresh', postJson({}));
  assert.equal(refresh.response.status, 202);
  assert.equal(refresh.body.merged, false);
  assert.equal(refresh.body.queued, false);
  assert.equal(refresh.body.job.type, 'manual');
  assert.equal(refresh.body.job.status, 'running');
  assert.deepEqual(refresh.body.job.requestedSymbols, ['600519', '000001']);

  const finished = await waitForJob(app, refresh.body.job.id);
  assert.equal(finished.status, 'success');
  assert.equal(finished.quoteCount, 2);
  assert.equal(finished.historyCount, 640);
  assert.equal(finished.successCount, 2);
  assert.equal(finished.failureCount, 0);

  const statusAfter = await server.request('/api/data/status');
  assert.equal(statusAfter.body.storage.quotes, 2);
  assert.equal(statusAfter.body.storage.historyPoints, 640);
  assert.equal(statusAfter.body.storage.jobs, 1);
  assert.ok(statusAfter.body.lastSuccessAt);

  const jobsAfter = await server.request('/api/data/jobs?limit=5');
  assert.equal(jobsAfter.body.total, 1);
  assert.equal(jobsAfter.body.items[0].id, refresh.body.job.id);
});

test('api: 运行中重复刷新合并任务，参数非法返回 400', async (t) => {
  const { app, provider, server } = await setupApp(t);
  const release = provider.holdNext();
  const first = await server.request('/api/data/refresh', postJson({}));
  const second = await server.request('/api/data/refresh', postJson({ symbols: ['600519'] }));
  assert.equal(second.response.status, 202);
  assert.equal(second.body.merged, true);
  assert.equal(second.body.queued, false);
  assert.equal(second.body.job.id, first.body.job.id);
  release();
  await waitForJob(app, first.body.job.id);

  const unknown = await server.request('/api/data/refresh', postJson({ symbols: ['999999'] }));
  assert.equal(unknown.response.status, 400);
  assert.equal(unknown.body.error.code, 'INVALID_SYMBOL');

  const numeric = await server.request('/api/data/refresh', postJson({ symbols: [600519] }));
  assert.equal(numeric.response.status, 400);
  assert.equal(numeric.body.error.code, 'INVALID_SYMBOL');

  const wrongType = await server.request('/api/data/refresh', postJson({ symbols: '600519' }));
  assert.equal(wrongType.response.status, 400);
  assert.equal(wrongType.body.error.code, 'INVALID_SYMBOLS');

  const arrayBody = await server.request('/api/data/refresh', postJson(['600519']));
  assert.equal(arrayBody.response.status, 400);
  assert.equal(arrayBody.body.error.code, 'INVALID_SYMBOLS');

  const badJson = await server.request('/api/data/refresh', postJson('{oops'));
  assert.equal(badJson.response.status, 400);
  assert.equal(badJson.body.error.code, 'INVALID_JSON');
});

test('api: active 子集任务时全量刷新入队，返回 queued 任务并在释放后补采', async (t) => {
  const { app, provider, server } = await setupApp(t);
  const release = provider.holdNext();
  const first = await server.request('/api/data/refresh', postJson({ symbols: ['600519'] }));
  assert.equal(first.response.status, 202);
  assert.equal(first.body.queued, false);
  assert.equal(first.body.job.status, 'running');

  const queued = await server.request('/api/data/refresh', postJson({}));
  assert.equal(queued.response.status, 202);
  assert.equal(queued.body.merged, false);
  assert.equal(queued.body.queued, true);
  assert.equal(queued.body.job.status, 'queued');
  assert.notEqual(queued.body.job.id, first.body.job.id);
  assert.deepEqual(queued.body.job.requestedSymbols, ['600519', '000001']);

  const merged = await server.request('/api/data/refresh', postJson({}));
  assert.equal(merged.response.status, 202);
  assert.equal(merged.body.merged, true);
  assert.equal(merged.body.queued, true);
  assert.equal(merged.body.job.id, queued.body.job.id);

  release();
  const firstDone = await waitForJob(app, first.body.job.id);
  assert.equal(firstDone.status, 'success');
  assert.equal(firstDone.quoteCount, 1);
  const queuedDone = await waitForJob(app, queued.body.job.id);
  assert.equal(queuedDone.status, 'success');
  assert.equal(queuedDone.quoteCount, 2);
  assert.equal(queuedDone.historyCount, 640);
  assert.equal(queuedDone.failureCount, 0);

  const status = await server.request('/api/data/status');
  assert.equal(status.body.storage.quotes, 2);
  assert.equal(status.body.storage.jobs, 2);
});

test('api: live 列表冷启动 miss 后 hit，详情返回 StockResponse 形状', async (t) => {
  const { provider, server } = await setupApp(t);

  const list = await server.request('/api/stocks?mode=live');
  assert.equal(list.response.status, 200);
  assert.equal(list.body.total, 2);
  assert.equal(list.body.dataSource, 'tencent');
  assert.equal(list.body.metadata.cache, 'miss');
  assert.equal(list.body.metadata.provider, 'tencent');
  assert.match(list.body.metadata.fetchedAt, /Z$/);
  assert.equal(list.body.asOf, '2026-12-03T16:14:33+08:00');
  assert.equal(list.body.items[0].symbol, '600519');
  assert.equal(list.body.items[0].price, 1485);

  const cached = await server.request('/api/stocks?mode=live');
  assert.equal(cached.body.metadata.cache, 'hit');
  assert.equal(provider.state.quoteCalls, 1);

  const detail = await server.request('/api/stocks/600519?mode=live&range=1W');
  assert.equal(detail.response.status, 200);
  assert.equal(detail.body.dataSource, 'tencent');
  assert.equal(detail.body.range, '1W');
  assert.equal(detail.body.stock.symbol, '600519');
  assert.equal(detail.body.stock.price, 1485);
  assert.equal(detail.body.stock.marketCap, 1856371000000);
  assert.deepEqual(detail.body.history.at(-1), { date: '2026-12-03', close: 1485 });
  assert.equal(detail.body.history.length, 5);
  assert.equal(detail.body.metadata.cache, 'miss');
  assert.equal(detail.body.metadata.provider, 'tencent');
  assert.equal(detail.body.historyMetadata.provider, 'tencent');

  const detailAgain = await server.request('/api/stocks/600519?mode=live&range=1M');
  assert.equal(detailAgain.body.metadata.cache, 'hit');
  assert.equal(detailAgain.body.history.length, 22);

  const unknown = await server.request('/api/stocks/999999?mode=live');
  assert.equal(unknown.response.status, 404);
  assert.equal(unknown.body.error.code, 'STOCK_NOT_FOUND');

  const badRange = await server.request('/api/stocks/600519?mode=live&range=2Y');
  assert.equal(badRange.response.status, 400);
  assert.equal(badRange.body.error.code, 'INVALID_RANGE');
});

test('api: 上游缺失时间与市值以 null 透传，不用抓取时间冒充行情时间', async (t) => {
  const provider = createFakeProvider({
    quoteAsOf: null,
    quoteOverrides: { 600519: { marketCap: null } },
  });
  const { server } = await setupApp(t, { provider });

  const list = await server.request('/api/stocks?mode=live');
  assert.equal(list.body.asOf, null);
  assert.ok(list.body.metadata.fetchedAt);

  const detail = await server.request('/api/stocks/600519?mode=live&range=1W');
  assert.equal(detail.body.asOf, null);
  assert.equal(detail.body.stock.marketCap, null);
  assert.ok(detail.body.metadata.fetchedAt);
  assert.match(detail.body.metadata.fetchedAt, /Z$/);
});

test('api: live 健康检查的 asOf 只取市场时间，抓取时间放 metadata', async (t) => {
  const { app, server } = await setupApp(t);
  const cold = await server.request('/api/health?mode=live');
  assert.equal(cold.response.status, 200);
  assert.equal(cold.body.dataSource, 'tencent');
  assert.equal(cold.body.asOf, null);
  assert.equal(cold.body.metadata.fetchedAt, null);

  const refresh = await server.request('/api/data/refresh', postJson({ symbols: ['600519'] }));
  await waitForJob(app, refresh.body.job.id);
  const warm = await server.request('/api/health?mode=live');
  assert.equal(warm.body.asOf, '2026-12-03T16:14:33+08:00');
  assert.ok(warm.body.metadata.fetchedAt);
  assert.equal(warm.body.metadata.provider, 'tencent');
});

test('api: live:false 时数据路由 503，未知数据路由 404', async (t) => {
  const database = tempDatabase();
  const app = createApp({ serveStatic: false, live: false });
  const server = await startTestServer(app);
  t.after(async () => {
    await app.locals.liveApi.close();
    await server.close();
    database.remove();
  });

  const status = await server.request('/api/data/status');
  assert.equal(status.response.status, 503);
  assert.equal(status.body.error.code, 'LIVE_DISABLED');

  const liveHealth = await server.request('/api/health?mode=live');
  assert.equal(liveHealth.response.status, 503);

  const unknown = await server.request('/api/data/unknown');
  assert.equal(unknown.response.status, 503);
});

test('api: live 模式下未知 /api/data 子路径返回 JSON 404', async (t) => {
  const { server } = await setupApp(t);
  const unknown = await server.request('/api/data/unknown');
  assert.equal(unknown.response.status, 404);
  assert.equal(unknown.body.error.code, 'NOT_FOUND');
});
