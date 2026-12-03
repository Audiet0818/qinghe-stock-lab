import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { createApp } from '../app.js';
import { startTestServer } from './helpers.js';

describe('GET /api/stocks?query= 搜索', () => {
  let ctx;
  before(async () => { ctx = await startTestServer(createApp()); });
  after(async () => { await ctx.close(); });

  async function search(query) {
    const pathname = `/api/stocks?query=${encodeURIComponent(query)}`;
    const { response, body } = await ctx.request(pathname);
    assert.equal(response.status, 200);
    assert.equal(body.total, body.items.length);
    return body.items;
  }

  it('代码搜索不区分大小写', async () => {
    for (const query of ['AAPL', 'aapl', 'AaPl']) {
      const items = await search(query);
      assert.equal(items.length, 1);
      assert.equal(items[0].symbol, 'AAPL');
    }
    const nvda = await search('nvd');
    assert.deepEqual(nvda.map((item) => item.symbol), ['NVDA']);
  });

  it('数字代码支持前缀匹配', async () => {
    const items = await search('600');
    assert.deepEqual(items.map((item) => item.symbol).sort(), ['600036', '600519', '600900']);
  });

  it('中文名称匹配（含部分匹配）', async () => {
    const maotai = await search('茅台');
    assert.deepEqual(maotai.map((item) => item.symbol), ['600519']);

    const tencent = await search('腾讯');
    assert.deepEqual(tencent.map((item) => item.symbol), ['00700']);

    const banks = await search('银行');
    assert.deepEqual(banks.map((item) => item.symbol).sort(), ['000001', '600036']);
  });

  it('英文名称匹配不区分大小写', async () => {
    const microsoft = await search('microsoft');
    assert.deepEqual(microsoft.map((item) => item.symbol), ['MSFT']);
    const apple = await search('APPLE');
    assert.deepEqual(apple.map((item) => item.symbol), ['AAPL']);
  });

  it('前后空格被忽略', async () => {
    const items = await search('  NVDA  ');
    assert.deepEqual(items.map((item) => item.symbol), ['NVDA']);
  });

  it('未知代码、中文名与符号返回空列表而不是错误', async () => {
    for (const query of ['ZZZZ', '不存在的股票', '000000', '🚀', '%', '<script>', '!@#$%^&*()']) {
      const items = await search(query);
      assert.equal(items.length, 0, `query=${query} 应无结果`);
    }
  });

  it('空字符串返回全部 12 只', async () => {
    const items = await search('');
    assert.equal(items.length, 12);
  });
});
