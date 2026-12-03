import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { createApp } from '../app.js';
import { AS_OF, DATA_SOURCE, getStockCount } from '../data/stocks.js';
import { startTestServer } from './helpers.js';

const REQUIRED_SYMBOLS = [
  '600519', '000001', '300750', '600036', '601318', '000858',
  '002594', '600900', 'AAPL', 'MSFT', 'NVDA', '00700',
];

const SUMMARY_KEYS = [
  'symbol', 'name', 'exchange', 'sector', 'currency', 'price', 'change', 'changePercent',
];

describe('GET /api/health', () => {
  let ctx;
  before(async () => { ctx = await startTestServer(createApp()); });
  after(async () => { await ctx.close(); });

  it('按契约返回健康状态', async () => {
    const { response, body } = await ctx.request('/api/health');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^application\/json/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(body, {
      status: 'ok',
      service: 'qinghe-api',
      dataSource: DATA_SOURCE,
      asOf: AS_OF,
    });
  });

  it('健康检查忽略查询参数', async () => {
    const { response, body } = await ctx.request('/api/health?probe=1');
    assert.equal(response.status, 200);
    assert.equal(body.status, 'ok');
  });
});

describe('GET /api/stocks 列表', () => {
  let ctx;
  before(async () => { ctx = await startTestServer(createApp()); });
  after(async () => { await ctx.close(); });

  it('默认返回全部固定样本（12 只）', async () => {
    const { response, body } = await ctx.request('/api/stocks');
    assert.equal(response.status, 200);
    assert.equal(body.dataSource, 'mock');
    assert.equal(body.asOf, AS_OF);
    assert.equal(body.total, 12);
    assert.equal(body.items.length, 12);
  });

  it('覆盖契约要求的 12 个代码，且代码唯一', async () => {
    const { body } = await ctx.request('/api/stocks');
    const symbols = body.items.map((item) => item.symbol);
    assert.equal(new Set(symbols).size, symbols.length);
    for (const symbol of REQUIRED_SYMBOLS) {
      assert.ok(symbols.includes(symbol), `缺少 ${symbol}`);
    }
    assert.equal(symbols.length, REQUIRED_SYMBOLS.length);
    assert.equal(body.total, getStockCount());
  });

  it('列表项字段与契约一致，不含描述或历史', async () => {
    const { body } = await ctx.request('/api/stocks');
    for (const item of body.items) {
      assert.deepEqual(Object.keys(item), SUMMARY_KEYS);
      assert.equal(typeof item.name, 'string');
      assert.ok(item.name.length > 0);
      assert.ok(Number.isFinite(item.price) && item.price > 0);
      assert.ok(Number.isFinite(item.change));
      assert.ok(Number.isFinite(item.changePercent));
      assert.ok(['SSE', 'SZSE', 'NASDAQ', 'HKEX'].includes(item.exchange));
      assert.ok(['CNY', 'USD', 'HKD'].includes(item.currency));
      assert.ok(item.sector.length > 0);
    }
  });

  it('空 query 与缺省 query 等价', async () => {
    const withoutQuery = await ctx.request('/api/stocks');
    const emptyQuery = await ctx.request('/api/stocks?query=');
    const blankQuery = await ctx.request('/api/stocks?query=%20%20');
    assert.equal(emptyQuery.body.total, 12);
    assert.equal(blankQuery.body.total, 12);
    assert.equal(emptyQuery.text, withoutQuery.text);
    assert.equal(blankQuery.text, withoutQuery.text);
  });
});
