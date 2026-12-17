/**
 * 量化路由与 app 集成测试：真实 HTTP（随机端口），provider 全离线注入。
 * 覆盖：createQuantHandlers 解析/错误映射/断开取消、Router 三种挂载、createApp 全链路与 429/禁用。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import express from 'express';

import { createApp } from '../app.js';
import { QUANT_STOCKS } from '../quant/provider.js';
import { QuantError } from '../quant/service.js';
import { createQuantHandlers, createQuantRouter, mountQuantRoutes } from '../quant/routes.js';
import { startTestServer } from './helpers.js';

const CLOCK0 = Date.parse('2026-12-17T02:30:00.000Z');
const DAY_MS = 86400000;
const JSON_TYPE = /^application\/json/;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(condition, timeoutMs = 1500) {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) return false;
    await delay(5);
  }
  return true;
}

function dayAt(i) {
  return new Date(Date.UTC(2025, 0, 1) + i * DAY_MS).toISOString().slice(0, 10);
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function makeStock(symbol = '600519') {
  const found = QUANT_STOCKS.find((item) => item.symbol === symbol);
  assert.ok(found);
  return { ...found };
}

function makePayloads() {
  const stock = makeStock();
  const candles = Array.from({ length: 320 }, (_, i) => {
    const close = round2(100 + i * 0.1);
    return {
      date: dayAt(i),
      open: round2(close - 0.02),
      high: round2(close + 0.2),
      low: round2(close - 0.2),
      close,
      volume: 1000 + (i % 5),
    };
  });
  const dates = candles.map((candle) => candle.date);
  return {
    daily: {
      stock,
      candles,
      asOf: '2026-12-17T15:00:00+08:00',
      provider: 'tencent',
      adjustment: 'qfq',
    },
    benchmark: {
      symbol: '000001',
      name: '上证指数',
      candles: dates.map((date, i) => ({
        date,
        open: 3000 + i,
        high: 3010 + i,
        low: 2990 + i,
        close: 3000 + i * 1.5,
        volume: 100000 + i,
      })),
      asOf: '2026-12-17T15:00:00+08:00',
      provider: 'tencent',
    },
    fundFlow: {
      points: dates.map((date, i) => ({
        date,
        mainNet: (i - 160) * 1000,
        smallNet: (i % 7) * 100,
        mediumNet: -(i % 5) * 50,
        largeNet: i * 10,
        superLargeNet: -i * 20,
      })),
      asOf: null,
      provider: 'eastmoney',
    },
    intraday: {
      stock,
      date: '2026-12-17',
      previousClose: 131.9,
      points: [
        { time: '09:30', price: 132.0, cumulativeVolume: 100, cumulativeAmount: 1_320_000, volume: 100, amount: 1_320_000, averagePrice: 132.0 },
        { time: '09:31', price: 132.2, cumulativeVolume: 150, cumulativeAmount: 1_981_000, volume: 50, amount: 661_000, averagePrice: 132.066667 },
        { time: '09:32', price: 131.8, cumulativeVolume: 230, cumulativeAmount: 3_036_200, volume: 80, amount: 1_054_400, averagePrice: 132.008696 },
        { time: '09:33', price: 132.1, cumulativeVolume: 300, cumulativeAmount: 3_962_500, volume: 70, amount: 926_300, averagePrice: 132.083333 },
      ],
      asOf: '2026-12-17T09:33:00+08:00',
      provider: 'tencent',
    },
  };
}

function createFakeProvider(payloads) {
  const calls = { daily: [], benchmark: 0, fundFlow: [], intraday: [] };
  const handlers = {};
  const provider = {
    fetchDaily(symbol) {
      calls.daily.push(symbol);
      if (handlers.fetchDaily) return handlers.fetchDaily(symbol);
      return Promise.resolve(structuredClone(payloads.daily));
    },
    fetchBenchmark() {
      calls.benchmark += 1;
      if (handlers.fetchBenchmark) return handlers.fetchBenchmark();
      return Promise.resolve(structuredClone(payloads.benchmark));
    },
    fetchFundFlow(symbol) {
      calls.fundFlow.push(symbol);
      if (handlers.fetchFundFlow) return handlers.fetchFundFlow(symbol);
      return Promise.resolve(structuredClone(payloads.fundFlow));
    },
    fetchIntraday(symbol) {
      calls.intraday.push(symbol);
      if (handlers.fetchIntraday) return handlers.fetchIntraday(symbol);
      return Promise.resolve(structuredClone(payloads.intraday));
    },
  };
  return { provider, calls, handlers };
}

function createStub(behavior = {}) {
  const calls = [];
  const service = {
    getQuant(symbol, range, options) {
      calls.push({ method: 'getQuant', symbol, range, options });
      if (behavior.getQuant) return behavior.getQuant(symbol, range, options);
      return Promise.resolve({ kind: 'quant', symbol, range: range ?? null });
    },
    getIntraday(symbol, options) {
      calls.push({ method: 'getIntraday', symbol, options });
      if (behavior.getIntraday) return behavior.getIntraday(symbol, options);
      return Promise.resolve({ kind: 'intraday', symbol });
    },
  };
  return { service, calls };
}

function captureLogger() {
  const lines = [];
  const capture = (...args) => lines.push(args.map((arg) => (arg instanceof Error ? `${arg.name}: ${arg.message}` : String(arg))).join(' '));
  return { logger: { error: capture, warn: capture, log: capture }, lines };
}

// ---------------------------------------------------------------------------
// 1. createQuantHandlers（独立 Express 挂载）
// ---------------------------------------------------------------------------

test('routes: createQuantHandlers 参数解析、成功响应、429 Retry-After、400、未知 500 不泄密', async () => {
  assert.throws(() => createQuantHandlers(null), TypeError);
  assert.throws(() => createQuantHandlers({}), TypeError);
  assert.throws(() => createQuantHandlers({ getQuant: async () => ({}) }), TypeError);
  assert.throws(() => createQuantHandlers({ getIntraday: async () => ({}) }), TypeError);

  const state = { mode: 'ok' };
  const stub = createStub({
    getQuant(symbol, range) {
      if (state.mode === 'busy') {
        return Promise.reject(new QuantError('QUANT_BUSY', '行情数据繁忙，请稍后重试', { status: 429, retryAfterSeconds: 1 }));
      }
      if (state.mode === 'bad') return Promise.reject(new QuantError('INVALID_RANGE', 'bad range', { status: 400 }));
      if (state.mode === 'boom') return Promise.reject(new Error('SECRET_INTERNAL_DETAIL'));
      return Promise.resolve({ kind: 'quant', symbol, range: range ?? null });
    },
    getIntraday(symbol) {
      if (state.mode === 'intra-boom') return Promise.reject(new QuantError('QUANT_UPSTREAM_UNAVAILABLE', 'upstream', { status: 502 }));
      return Promise.resolve({ kind: 'intraday', symbol });
    },
  });
  const { logger, lines } = captureLogger();
  const handlers = createQuantHandlers(stub.service, { logger });
  const app = express();
  app.get('/api/quant/:symbol/intraday', handlers.getIntraday);
  app.get('/api/quant/:symbol', handlers.getQuant);
  const srv = await startTestServer(app);
  try {
    let res = await srv.request('/api/quant/600519?range=1M');
    assert.equal(res.response.status, 200);
    assert.match(res.response.headers.get('content-type') ?? '', JSON_TYPE);
    assert.deepEqual(res.body, { kind: 'quant', symbol: '600519', range: '1M' });
    assert.equal(stub.calls.length, 1);
    assert.equal(stub.calls[0].method, 'getQuant');
    assert.equal(stub.calls[0].symbol, '600519');
    assert.equal(stub.calls[0].range, '1M');
    assert.equal(stub.calls[0].options.signal.aborted, false);

    res = await srv.request('/api/quant/600519');
    assert.equal(res.response.status, 200);
    assert.equal(res.body.range, null);
    assert.equal(stub.calls.length, 2);
    assert.equal(stub.calls[1].range, undefined);
    assert.notEqual(stub.calls[0].options.signal, stub.calls[1].options.signal, 'each request gets its own aborter');

    res = await srv.request('/api/quant/600519/intraday');
    assert.equal(res.response.status, 200);
    assert.deepEqual(res.body, { kind: 'intraday', symbol: '600519' });
    assert.equal(stub.calls.at(-1).method, 'getIntraday');
    assert.equal(stub.calls.at(-1).symbol, '600519');
    assert.equal(typeof stub.calls.at(-1).options.signal.aborted, 'boolean');

    // 重复 range 参数（Express 解析为数组）在 handler 层直接 400，不调用 service。
    const beforeDup = stub.calls.length;
    res = await srv.request('/api/quant/600519?range=1W&range=1M');
    assert.equal(res.response.status, 400);
    assert.equal(res.body.error.code, 'INVALID_RANGE');
    assert.ok(res.body.error.message.length > 0);
    assert.equal(stub.calls.length, beforeDup);
    assert.equal(lines.length, 0);

    state.mode = 'busy';
    res = await srv.request('/api/quant/600519?range=1W');
    assert.equal(res.response.status, 429);
    assert.equal(res.response.headers.get('retry-after'), '1');
    assert.deepEqual(res.body, { error: { code: 'QUANT_BUSY', message: '行情数据繁忙，请稍后重试', retryAfterSeconds: 1 } });
    assert.equal(lines.length, 0);

    state.mode = 'bad';
    res = await srv.request('/api/quant/600519?range=9X');
    assert.equal(res.response.status, 400);
    assert.deepEqual(res.body, { error: { code: 'INVALID_RANGE', message: 'bad range' } });
    assert.equal(res.response.headers.get('retry-after'), null);

    state.mode = 'intra-boom';
    res = await srv.request('/api/quant/600519/intraday');
    assert.equal(res.response.status, 502);
    assert.equal(res.body.error.code, 'QUANT_UPSTREAM_UNAVAILABLE');
    assert.equal(res.response.headers.get('retry-after'), null);

    state.mode = 'boom';
    res = await srv.request('/api/quant/600519?range=1W');
    assert.equal(res.response.status, 500);
    assert.deepEqual(res.body, { error: { code: 'INTERNAL_ERROR', message: '服务开小差了，请稍后再试' } });
    assert.equal(res.text.includes('SECRET_INTERNAL_DETAIL'), false, 'internal error detail must not leak to client');
    assert.equal(lines.length, 1);
    assert.match(lines[0], /SECRET_INTERNAL_DETAIL/);
    assert.match(lines[0], /qinghe-quant/);

    state.mode = 'ok';
    res = await srv.request('/api/quant/600036?range=1Y');
    assert.equal(res.response.status, 200);
    assert.deepEqual(res.body, { kind: 'quant', symbol: '600036', range: '1Y' });
    assert.equal(lines.length, 1, 'success must not log');
  } finally {
    await srv.close();
  }
});

test('routes: 客户端在等待中断开时 AbortSignal 被触发、不写 502、不记未知错误', async () => {
  let routeSignal = null;
  let abortObserved;
  const aborted = new Promise((resolve) => {
    abortObserved = resolve;
  });
  const stub = createStub({
    getQuant(symbol, range, options) {
      routeSignal = options.signal;
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => {
          abortObserved(options.signal.reason);
          const error = new Error('The operation was aborted');
          error.name = 'AbortError';
          reject(error);
        }, { once: true });
      });
    },
  });
  const { logger, lines } = captureLogger();
  const handlers = createQuantHandlers(stub.service, { logger });
  const app = express();
  app.get('/api/quant/:symbol', handlers.getQuant);
  const srv = await startTestServer(app);
  try {
    const controller = new AbortController();
    const pending = srv.request('/api/quant/600519?range=1W', { signal: controller.signal }).catch((error) => error);
    assert.equal(await waitFor(() => routeSignal !== null), true, 'service should be called');
    assert.equal(routeSignal.aborted, false);
    controller.abort();
    const clientError = await pending;
    assert.ok(clientError instanceof Error);
    assert.equal(await waitFor(() => routeSignal.aborted), true, 'server-side signal must abort on client disconnect');
    await Promise.race([aborted, delay(1000)]);
    await delay(40);
    assert.equal(lines.length, 0, 'client disconnect must not be logged as unknown error');
  } finally {
    await srv.close();
  }
});

test('routes: 客户端仍连接时服务端 AbortError / QUANT_ABORTED 必须回 499，不静默、不记未知异常', async () => {
  const state = { mode: 'quant-499' };
  const stub = createStub({
    getQuant() {
      if (state.mode === 'quant-499') {
        return Promise.reject(new QuantError('QUANT_ABORTED', '上游已取消', { status: 499 }));
      }
      if (state.mode === 'quant-no-status') {
        return Promise.reject(new QuantError('QUANT_ABORTED', '上游已取消'));
      }
      const error = new Error('The operation was aborted');
      error.name = 'AbortError';
      error.code = 'ABORT_ERR';
      return Promise.reject(error);
    },
    getIntraday() {
      const error = new Error('The operation was aborted');
      error.name = 'AbortError';
      return Promise.reject(error);
    },
  });
  const { logger, lines } = captureLogger();
  const handlers = createQuantHandlers(stub.service, { logger });
  const app = express();
  app.get('/api/quant/:symbol/intraday', handlers.getIntraday);
  app.get('/api/quant/:symbol', handlers.getQuant);
  const srv = await startTestServer(app);
  try {
    let res = await srv.request('/api/quant/600519?range=1W');
    assert.equal(res.response.status, 499);
    assert.match(res.response.headers.get('content-type') ?? '', JSON_TYPE);
    assert.deepEqual(res.body, { error: { code: 'QUANT_ABORTED', message: '上游已取消' } });
    assert.equal(res.response.headers.get('retry-after'), null);

    state.mode = 'quant-no-status';
    res = await srv.request('/api/quant/600519?range=1W');
    assert.equal(res.response.status, 499, 'QUANT_ABORTED 即使构造漏 status 也固定 499');
    assert.deepEqual(res.body, { error: { code: 'QUANT_ABORTED', message: '上游已取消' } });

    state.mode = 'raw-abort';
    res = await srv.request('/api/quant/600519?range=1W');
    assert.equal(res.response.status, 499);
    assert.deepEqual(res.body, { error: { code: 'QUANT_ABORTED', message: '请求已取消' } });

    res = await srv.request('/api/quant/600519/intraday');
    assert.equal(res.response.status, 499);
    assert.deepEqual(res.body, { error: { code: 'QUANT_ABORTED', message: '请求已取消' } });

    assert.equal(lines.length, 0, '服务端主动 abort 不应被记为未知内部错误');
  } finally {
    await srv.close();
  }
});
test('routes: 响应已结束且 signal 未 aborted 时迟到的 AbortError 静默，不二次写响应也不记日志', async () => {
  let rejectService;
  const pending = new Promise((_resolve, reject) => {
    rejectService = reject;
  });
  const stub = createStub({
    getQuant() {
      return pending;
    },
  });
  const { logger, lines } = captureLogger();
  const handlers = createQuantHandlers(stub.service, { logger });
  const res = new EventEmitter();
  res.writableEnded = false;
  res.destroyed = false;
  res.statusCode = 200;
  const writes = [];
  res.setHeader = (...args) => writes.push(['setHeader', ...args]);
  res.status = (code) => {
    res.statusCode = code;
    writes.push(['status', code]);
    return res;
  };
  res.json = (body) => {
    writes.push(['json', body]);
    res.writableEnded = true;
    return res;
  };
  const handling = handlers.getQuant({ params: { symbol: '600519' }, query: { range: '1W' } }, res);
  await delay(0);
  assert.equal(stub.calls.length, 1, '服务应已开始等待');

  // 模拟响应已结束：onClose 看到 writableEnded=true，不会 abort signal；
  // 随后服务才迟到抛出 AbortError，此时只能静默。
  res.writableEnded = true;
  res.emit('close');
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  rejectService(error);
  await handling;

  assert.deepEqual(writes, [], '响应已结束后不得再写 499/500');
  assert.deepEqual(lines, [], '已结束响应上的迟到 abort 不应记为未知异常');
});
// ---------------------------------------------------------------------------
// 2. createQuantRouter / mountQuantRoutes 三种挂载方式
// ---------------------------------------------------------------------------

test('routes: createQuantRouter / mountQuantRoutes 支持根挂载、前缀挂载与 mount 助手', async () => {
  assert.throws(() => createQuantRouter(null), TypeError);
  assert.throws(() => createQuantRouter({ getQuant() {} }), TypeError);
  assert.throws(() => mountQuantRoutes(null, createStub().service), TypeError);
  assert.throws(() => mountQuantRoutes(express(), {}), TypeError);

  for (const mode of ['root', 'prefixed', 'mount']) {
    const stub = createStub();
    const app = express();
    if (mode === 'root') app.use(createQuantRouter(stub.service));
    if (mode === 'prefixed') app.use('/api/quant', createQuantRouter(stub.service));
    if (mode === 'mount') assert.equal(mountQuantRoutes(app, stub.service), app);
    const srv = await startTestServer(app);
    try {
      let res = await srv.request('/api/quant/600519?range=3M');
      assert.equal(res.response.status, 200, mode);
      assert.deepEqual(res.body, { kind: 'quant', symbol: '600519', range: '3M' }, mode);
      assert.equal(stub.calls.at(-1).method, 'getQuant', mode);
      assert.equal(stub.calls.at(-1).range, '3M', mode);

      res = await srv.request('/api/quant/600519/intraday');
      assert.equal(res.response.status, 200, mode);
      assert.deepEqual(res.body, { kind: 'intraday', symbol: '600519' }, mode);
      assert.equal(stub.calls.at(-1).method, 'getIntraday', mode);

      // range 默认不传 → service 收到 undefined（由 service 决定 3M 默认）。
      res = await srv.request('/api/quant/300750');
      assert.equal(res.response.status, 200, mode);
      assert.equal(stub.calls.at(-1).range, undefined, mode);
    } finally {
      await srv.close();
    }
  }
});

// ---------------------------------------------------------------------------
// 3. createApp 全链路（真实 service + fake provider）
// ---------------------------------------------------------------------------

test('app: /api/quant 全链路（1W/默认3M/1Y、400、分时、缓存命中、close 后重载）', async () => {
  const payloads = makePayloads();
  const { provider, calls } = createFakeProvider(payloads);
  const clock = { now: CLOCK0 };
  const app = createApp({ quantProvider: provider, now: () => clock.now });
  const srv = await startTestServer(app);
  try {
    let res = await srv.request('/api/quant/600519?range=1W');
    assert.equal(res.response.status, 200);
    assert.equal(res.response.headers.get('cache-control'), 'no-store');
    assert.match(res.response.headers.get('content-type') ?? '', JSON_TYPE);
    const body = res.body;
    assert.equal(body.symbol, '600519');
    assert.equal(body.stock.symbol, '600519');
    assert.equal(body.range, '1W');
    assert.equal(body.adjustment, 'qfq');
    assert.equal(body.asOf, '2026-12-17T15:00:00+08:00');
    assert.equal(body.fetchedAt, new Date(CLOCK0).toISOString());
    assert.equal(body.candles.length, 5);
    assert.deepEqual(body.candles, payloads.daily.candles.slice(-5));
    assert.equal(body.indicators.ma60.length, 5);
    assert.notEqual(body.indicators.ma60[0], null);
    assert.deepEqual(body.signals, []);
    assert.equal(body.benchmark.symbol, '000001');
    assert.equal(body.benchmark.points.length, 5);
    assert.equal(body.benchmark.points[0].relative, 0);
    assert.equal(body.fundFlow.provider, 'eastmoney');
    assert.equal(body.fundFlow.status, 'ok');
    assert.equal(body.fundFlow.points.length, 5);
    assert.equal(body.metadata.dailyProvider, 'tencent');
    assert.equal(body.metadata.warmupBars, 320);
    assert.deepEqual(body.metadata.cache, { daily: 'miss', benchmark: 'miss', fundFlow: 'miss' });
    assert.deepEqual(calls, { daily: ['600519'], benchmark: 1, fundFlow: ['600519'], intraday: [] });

    res = await srv.request('/api/quant/600519');
    assert.equal(res.response.status, 200);
    assert.equal(res.body.range, '3M');
    assert.equal(res.body.candles.length, 66);
    assert.deepEqual(res.body.metadata.cache, { daily: 'hit', benchmark: 'hit', fundFlow: 'hit' });
    assert.deepEqual(calls.daily, ['600519']);
    assert.equal(calls.benchmark, 1);
    assert.deepEqual(calls.fundFlow, ['600519']);

    res = await srv.request('/api/quant/600519?range=1Y');
    assert.equal(res.response.status, 200);
    assert.equal(res.body.range, '1Y');
    assert.equal(res.body.candles.length, 252);
    assert.equal(res.body.candles[0].date, payloads.daily.candles[68].date);
    assert.deepEqual(calls.daily, ['600519']);

    // 400：未知 symbol / 非法 range / 重复 range，不触发新的上游请求。
    res = await srv.request('/api/quant/000002?range=1W');
    assert.equal(res.response.status, 400);
    assert.equal(res.body.error.code, 'INVALID_SYMBOL');
    res = await srv.request('/api/quant/600519?range=2W');
    assert.equal(res.response.status, 400);
    assert.equal(res.body.error.code, 'INVALID_RANGE');
    assert.equal(res.response.headers.get('retry-after'), null);
    res = await srv.request('/api/quant/600519?range=1W&range=1M');
    assert.equal(res.response.status, 400);
    assert.equal(res.body.error.code, 'INVALID_RANGE');
    assert.equal(calls.daily.length, 1);
    assert.equal(calls.benchmark, 1);
    assert.equal(calls.fundFlow.length, 1);

    // 分时独立缓存。
    res = await srv.request('/api/quant/600519/intraday');
    assert.equal(res.response.status, 200);
    assert.equal(res.body.symbol, '600519');
    assert.equal(res.body.date, '2026-12-17');
    assert.equal(res.body.previousClose, 131.9);
    assert.equal(res.body.points.length, 4);
    assert.deepEqual(res.body.points, payloads.intraday.points);
    assert.equal(res.body.metadata.provider, 'tencent');
    assert.deepEqual(res.body.metadata.cache, { intraday: 'miss' });
    assert.deepEqual(calls.intraday, ['600519']);
    res = await srv.request('/api/quant/600519/intraday');
    assert.equal(res.response.status, 200);
    assert.deepEqual(res.body.metadata.cache, { intraday: 'hit' });
    assert.deepEqual(calls.intraday, ['600519']);

    // 既有 demo 健康检查不受影响。
    res = await srv.request('/api/health');
    assert.equal(res.response.status, 200);
    assert.equal(res.body.status, 'ok');

    // app.locals.quantApi.close(): 清空缓存并释放服务；下一次请求重新懒加载并重抓。
    await app.locals.quantApi.close();
    clock.now = CLOCK0 + 1000;
    res = await srv.request('/api/quant/600519?range=1W');
    assert.equal(res.response.status, 200);
    assert.equal(res.body.candles.length, 5);
    assert.equal(res.body.fetchedAt, new Date(CLOCK0 + 1000).toISOString());
    assert.deepEqual(res.body.metadata.cache, { daily: 'miss', benchmark: 'miss', fundFlow: 'miss' });
    assert.deepEqual(calls.daily, ['600519', '600519']);
    assert.equal(calls.benchmark, 2);
    assert.equal(calls.fundFlow.length, 2);
  } finally {
    await app.locals.quantApi.close();
    await srv.close();
  }
});

test('app: 慢日线超过 maxWaitMs → 429 + Retry-After；in-flight 完成后缓存命中恢复', async () => {
  const payloads = makePayloads();
  const { provider, calls, handlers } = createFakeProvider(payloads);
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  handlers.fetchDaily = async () => {
    await gate;
    return structuredClone(payloads.daily);
  };
  const app = createApp({ quantProvider: provider, now: () => CLOCK0, quantOptions: { maxWaitMs: 40 } });
  const srv = await startTestServer(app);
  try {
    const started = Date.now();
    let res = await srv.request('/api/quant/600519?range=1W');
    assert.equal(res.response.status, 429);
    assert.equal(res.response.headers.get('retry-after'), '1');
    assert.equal(res.body.error.code, 'QUANT_BUSY');
    assert.equal(res.body.error.retryAfterSeconds, 1);
    assert.ok(res.body.error.message.length > 0);
    assert.ok(Date.now() - started >= 25, 'should wait for the wait budget');
    assert.deepEqual(calls.daily, ['600519']);
    assert.equal(calls.benchmark, 1);
    assert.equal(calls.fundFlow.length, 1);

    release();
    await delay(50); // 让已超时请求的底层首次抓取完成并回填缓存
    res = await srv.request('/api/quant/600519?range=1W');
    assert.equal(res.response.status, 200);
    assert.equal(res.body.candles.length, 5);
    assert.equal(res.body.metadata.cache.daily, 'hit');
    assert.equal(res.body.metadata.cache.benchmark, 'hit');
    assert.equal(res.body.metadata.cache.fundFlow, 'hit');
    assert.deepEqual(calls.daily, ['600519'], 'in-flight shared fetch must complete into cache and not be retried');
  } finally {
    release();
    await app.locals.quantApi.close();
    await srv.close();
  }
});

test('app: quant=false 时 /api/quant 两个入口均 503 QUANT_DISABLED', async () => {
  const app = createApp({ quant: false });
  assert.equal(app.locals.quantApi.enabled, false);
  const srv = await startTestServer(app);
  try {
    let res = await srv.request('/api/quant/600519?range=1W');
    assert.equal(res.response.status, 503);
    assert.deepEqual(res.body, { error: { code: 'QUANT_DISABLED', message: '量化看板未启用' } });
    res = await srv.request('/api/quant/600519/intraday');
    assert.equal(res.response.status, 503);
    assert.deepEqual(res.body, { error: { code: 'QUANT_DISABLED', message: '量化看板未启用' } });
    await app.locals.quantApi.close();
  } finally {
    await srv.close();
  }
});
