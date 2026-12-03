import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { createApp } from '../app.js';
import { AS_OF, DEFAULT_RANGE, RANGE_LENGTHS } from '../data/stocks.js';
import { assertWeekday, round2, startTestServer } from './helpers.js';

const DETAIL_KEYS = [
  'symbol', 'name', 'exchange', 'sector', 'currency', 'price', 'previousClose',
  'open', 'high', 'low', 'volume', 'marketCap', 'change', 'changePercent', 'description',
];

describe('GET /api/stocks/:symbol 详情与历史', () => {
  let ctx;
  let stocks;
  before(async () => {
    ctx = await startTestServer(createApp());
    const list = await ctx.request('/api/stocks');
    stocks = list.body.items;
  });
  after(async () => { await ctx.close(); });

  it('缺省区间为 1M，字段与契约一致', async () => {
    const { response, body } = await ctx.request('/api/stocks/600519');
    assert.equal(response.status, 200);
    assert.equal(body.range, DEFAULT_RANGE);
    assert.equal(body.range, '1M');
    assert.equal(body.dataSource, 'mock');
    assert.equal(body.asOf, AS_OF);
    assert.deepEqual(Object.keys(body.stock), DETAIL_KEYS);
    assert.equal(body.stock.symbol, '600519');
    assert.equal(body.stock.name, '贵州茅台');
    assert.ok(body.stock.description.length > 10);
    assert.deepEqual(Object.keys(body.history[0]), ['date', 'close']);
  });

  it('每个区间返回固定数量的工作日样本，最后一天为 2026-12-02', async () => {
    for (const [range, length] of Object.entries(RANGE_LENGTHS)) {
      const { response, body } = await ctx.request(`/api/stocks/600519?range=${range}`);
      assert.equal(response.status, 200);
      assert.equal(body.history.length, length, `${range} 长度`);
      assert.equal(body.history.at(-1).date, '2026-12-02');
      assert.equal(body.history.at(-1).close, body.stock.price);
      assert.equal(body.range, range);

      const dates = body.history.map((point) => point.date);
      assert.equal(new Set(dates).size, dates.length, '日期不重复');
      for (let index = 0; index < dates.length; index += 1) {
        assert.match(dates[index], /^\d{4}-\d{2}-\d{2}$/);
        assert.ok(assertWeekday(dates[index]), `${dates[index]} 不是工作日`);
        if (index > 0) {
          assert.ok(dates[index] > dates[index - 1], '日期严格升序');
        }
        assert.ok(Number.isFinite(body.history[index].close));
        assert.ok(body.history[index].close > 0);
      }
    }
  });

  it('短区间是 1Y 序列的尾部切片（数值完全一致）', async () => {
    const yearly = (await ctx.request('/api/stocks/600519?range=1Y')).body.history;
    for (const range of ['3M', '1M', '1W']) {
      const slice = (await ctx.request(`/api/stocks/600519?range=${range}`)).body.history;
      assert.deepEqual(slice, yearly.slice(-RANGE_LENGTHS[range]), `${range} 切片`);
    }
  });

  it('12 只股票在全部区间下的盘口与涨跌数值自洽', async () => {
    for (const summary of stocks) {
      for (const range of Object.keys(RANGE_LENGTHS)) {
        const { response, body } = await ctx.request(
          `/api/stocks/${encodeURIComponent(summary.symbol)}?range=${range}`,
        );
        assert.equal(response.status, 200, `${summary.symbol} ${range}`);
        const stock = body.stock;
        assert.equal(stock.symbol, summary.symbol);
        assert.equal(stock.price, summary.price);
        assert.equal(stock.change, summary.change);
        assert.equal(stock.changePercent, summary.changePercent);

        // change = price - previousClose，changePercent 基于两者计算。
        assert.equal(stock.change, round2(stock.price - stock.previousClose));
        assert.equal(stock.changePercent, round2((stock.change / stock.previousClose) * 100));

        // 当日振幅包含开盘价与现价。
        assert.ok(stock.high >= Math.max(stock.open, stock.price), `${stock.symbol} high`);
        assert.ok(stock.low <= Math.min(stock.open, stock.price), `${stock.symbol} low`);
        assert.ok(stock.low > 0);
        assert.ok(stock.high > stock.low);
        assert.ok(Number.isInteger(stock.volume) && stock.volume > 0);
        assert.ok(Number.isFinite(stock.marketCap) && stock.marketCap > 0);
        assert.ok(stock.description.length > 0);
        assert.equal(stock.currency, summary.currency);
        assert.equal(stock.exchange, summary.exchange);
        assert.equal(stock.sector, summary.sector);
        assert.equal(stock.name, summary.name);
      }
    }
  });

  it('symbol 大小写不敏感，前后空格可容忍', async () => {
    for (const symbol of ['aapl', 'AAPL', 'Aapl']) {
      const { response, body } = await ctx.request(`/api/stocks/${symbol}`);
      assert.equal(response.status, 200);
      assert.equal(body.stock.symbol, 'AAPL');
    }
    const padded = await ctx.request('/api/stocks/%20MSFT%20');
    assert.equal(padded.response.status, 200);
    assert.equal(padded.body.stock.symbol, 'MSFT');
  });

  it('历史最后一日收盘价与当前价一致（全部股票）', async () => {
    for (const summary of stocks) {
      const { body } = await ctx.request(`/api/stocks/${summary.symbol}?range=1W`);
      assert.equal(body.history.at(-1).close, body.stock.price, summary.symbol);
      assert.equal(body.history.at(-2).close, body.stock.previousClose, `${summary.symbol} 前收`);
    }
  });
});
