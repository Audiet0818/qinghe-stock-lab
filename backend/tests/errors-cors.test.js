import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { createApp } from '../app.js';
import { startTestServer } from './helpers.js';

describe('404 与区间校验', () => {
  let ctx;
  before(async () => { ctx = await startTestServer(createApp()); });
  after(async () => { await ctx.close(); });

  it('未知股票返回 404 STOCK_NOT_FOUND', async () => {
    for (const symbol of ['999999', 'NOPE', '123456']) {
      const { response, body } = await ctx.request(`/api/stocks/${symbol}`);
      assert.equal(response.status, 404);
      assert.match(response.headers.get('content-type'), /application\/json/);
      assert.deepEqual(body, {
        error: {
          code: 'STOCK_NOT_FOUND',
          message: '没有找到该股票，试试其他代码或名称',
        },
      });
    }
  });

  it('非法区间返回 400 INVALID_RANGE', async () => {
    const invalidQueries = ['range=2W', 'range=1w', 'range=', 'range=5Y', 'range=1M%20', 'range=1W&range=1M'];
    for (const query of invalidQueries) {
      const { response, body } = await ctx.request(`/api/stocks/600519?${query}`);
      assert.equal(response.status, 400, query);
      assert.deepEqual(body, {
        error: {
          code: 'INVALID_RANGE',
          message: '请选择 1W、1M、3M 或 1Y',
        },
      });
    }
  });

  it('非法区间优先于股票不存在返回 400', async () => {
    const { response, body } = await ctx.request('/api/stocks/999999?range=9Y');
    assert.equal(response.status, 400);
    assert.equal(body.error.code, 'INVALID_RANGE');
  });

  it('未知 /api 路径返回 JSON 404', async () => {
    for (const pathname of ['/api', '/api/nope', '/api/stocks/600519/history', '/api/health/extra']) {
      const { response, body } = await ctx.request(pathname);
      assert.equal(response.status, 404, pathname);
      assert.match(response.headers.get('content-type'), /application\/json/);
      assert.equal(body.error.code, 'NOT_FOUND');
    }
  });

  it('未知 API 的 POST/DELETE 也不回落到 HTML', async () => {
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const { response, body } = await ctx.request('/api/stocks', { method });
      assert.equal(response.status, 404, method);
      assert.equal(body.error.code, 'NOT_FOUND');
    }
  });
});

describe('CORS', () => {
  describe('默认放开任意来源（本地开发）', () => {
    let ctx;
    before(async () => { ctx = await startTestServer(createApp({ corsOrigin: '*' })); });
    after(async () => { await ctx.close(); });

    it('GET 带 Origin 时返回 ACAO *', async () => {
      const { response } = await ctx.request('/api/stocks', {
        headers: { Origin: 'http://localhost:5173' },
      });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('access-control-allow-origin'), '*');
    });

    it('OPTIONS 预检返回 204 与允许的方法/头', async () => {
      const { response } = await ctx.request('/api/stocks', {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:5173',
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Headers': 'content-type',
        },
      });
      assert.equal(response.status, 204);
      assert.equal(response.headers.get('access-control-allow-origin'), '*');
      assert.match(response.headers.get('access-control-allow-methods'), /GET/);
      assert.match(response.headers.get('access-control-allow-headers'), /content-type/i);
    });
  });

  describe('CORS_ORIGIN 白名单', () => {
    let ctx;
    before(async () => {
      ctx = await startTestServer(createApp({
        corsOrigin: 'http://localhost:5173, http://127.0.0.1:5173',
      }));
    });
    after(async () => { await ctx.close(); });

    it('回显白名单内的 Origin 并带 Vary', async () => {
      const { response } = await ctx.request('/api/health', {
        headers: { Origin: 'http://localhost:5173' },
      });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('access-control-allow-origin'), 'http://localhost:5173');
      assert.match(response.headers.get('vary') ?? '', /Origin/i);
    });

    it('白名单外的 Origin 不返回 ACAO，但请求照常响应', async () => {
      const { response, body } = await ctx.request('/api/health', {
        headers: { Origin: 'https://evil.example' },
      });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('access-control-allow-origin'), null);
      assert.equal(body.status, 'ok');
    });
  });
});
