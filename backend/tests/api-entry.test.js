import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import vercelApp from '../../api/index.js';
import { createApp } from '../app.js';
import { startTestServer } from './helpers.js';

describe('Vercel 入口重写（__path）', () => {
  let ctx;
  before(async () => { ctx = await startTestServer(createApp()); });
  after(async () => { await ctx.close(); });

  it('api/index.js 默认导出的是一个可调用的应用', async () => {
    assert.equal(typeof vercelApp, 'function');
    const entry = await startTestServer(vercelApp);
    try {
      const { response, body } = await entry.request('/api/health');
      assert.equal(response.status, 200);
      assert.equal(body.service, 'qinghe-api');
    } finally {
      await entry.close();
    }
  });

  it('从 __path 还原详情路径并保留 range', async () => {
    const { response, body } = await ctx.request(
      '/api/index.js?__path=stocks/600519&range=1Y',
    );
    assert.equal(response.status, 200);
    assert.equal(body.range, '1Y');
    assert.equal(body.history.length, 252);
    assert.equal(body.stock.symbol, '600519');
  });

  it('从 __path 还原列表路径并保留中文 query', async () => {
    const { response, body } = await ctx.request(
      `/api/index.js?__path=stocks&query=${encodeURIComponent('银行')}`,
    );
    assert.equal(response.status, 200);
    assert.equal(body.total, 2);
    assert.deepEqual(body.items.map((item) => item.symbol).sort(), ['000001', '600036']);
  });

  it('兼容 /index 入口与 health', async () => {
    const { response, body } = await ctx.request('/index?__path=health');
    assert.equal(response.status, 200);
    assert.equal(body.status, 'ok');
  });

  it('__path 不存在时按 __path 空值处理（/api 根）', async () => {
    const { response, body } = await ctx.request('/api/index.js?__path=');
    assert.equal(response.status, 404);
    assert.equal(body.error.code, 'NOT_FOUND');
  });

  it('还原后的错误码与直连一致', async () => {
    const missing = await ctx.request('/api/index.js?__path=stocks/999999');
    assert.equal(missing.response.status, 404);
    assert.equal(missing.body.error.code, 'STOCK_NOT_FOUND');

    const invalid = await ctx.request('/api/index.js?__path=stocks/600519&range=9Y');
    assert.equal(invalid.response.status, 400);
    assert.equal(invalid.body.error.code, 'INVALID_RANGE');
  });

  it('剔除 __path 后不泄漏内部参数', async () => {
    const { body } = await ctx.request('/api/index.js?__path=stocks/600519&range=1W');
    assert.equal(body.range, '1W');
    assert.equal(body.history.length, 5);
    assert.equal(Object.prototype.hasOwnProperty.call(body, '__path'), false);
  });

  it('恶意 __path 仅产生 404，不会穿越或 500', async () => {
    for (const marker of ['..%2F..%2Fetc%2Fpasswd', 'http:%2F%2Fevil.example', '%2F%2Fevil.example%2Fapi']) {
      const { response, body } = await ctx.request(`/api/index.js?__path=${marker}`);
      assert.equal(response.status, 404, marker);
      assert.equal(body.error.code, 'NOT_FOUND');
    }
  });

  it('平台保留后缀时不依赖 __path', async () => {
    const { response, body } = await ctx.request('/api/index.js/stocks/AAPL?range=1W');
    assert.equal(response.status, 200);
    assert.equal(body.stock.symbol, 'AAPL');
    assert.equal(body.history.length, 5);
  });
});
