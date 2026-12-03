import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import { createApp } from '../app.js';
import { startTestServer } from './helpers.js';

describe('生产静态托管与 SPA fallback', () => {
  let ctx;
  let staticDir;

  before(async () => {
    staticDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qinghe-static-'));
    await fs.mkdir(path.join(staticDir, 'assets'), { recursive: true });
    await fs.writeFile(
      path.join(staticDir, 'index.html'),
      '<!doctype html><html><body><div id="root">青禾行情 SPA</div></body></html>',
      'utf8',
    );
    await fs.writeFile(path.join(staticDir, 'assets', 'app.js'), 'console.log("qinghe");', 'utf8');
    ctx = await startTestServer(createApp({ staticDir, serveStatic: true }));
  });

  after(async () => {
    await ctx.close();
    await fs.rm(staticDir, { recursive: true, force: true });
  });

  it('根路径返回 index.html', async () => {
    const { response, text } = await ctx.request('/');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);
    assert.match(text, /青禾行情 SPA/);
  });

  it('静态资源按真实文件返回', async () => {
    const { response, text } = await ctx.request('/assets/app.js');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /javascript/);
    assert.match(text, /qinghe/);
  });

  it('非 /api 的深链接回落到 index.html', async () => {
    for (const pathname of ['/stocks/600519', '/about', '/watchlist', '/stocks/AAPL']) {
      const { response, text } = await ctx.request(pathname);
      assert.equal(response.status, 200, pathname);
      assert.match(response.headers.get('content-type'), /text\/html/);
      assert.match(text, /青禾行情 SPA/);
    }
  });

  it('未知 /api 仍返回 JSON 404，不落到 SPA', async () => {
    const { response, body } = await ctx.request('/api/does-not-exist');
    assert.equal(response.status, 404);
    assert.match(response.headers.get('content-type'), /application\/json/);
    assert.equal(body.error.code, 'NOT_FOUND');
  });

  it('非 GET 的非 API 请求不参与 SPA fallback', async () => {
    const { response, body } = await ctx.request('/stocks/600519', { method: 'POST' });
    assert.equal(response.status, 404);
    assert.match(response.headers.get('content-type'), /application\/json/);
    assert.equal(body.error.code, 'NOT_FOUND');
  });

  it('dist 在服务启动之后生成也能立即被托管', async () => {
    const lateDir = path.join(staticDir, 'late-dist');
    const late = await startTestServer(createApp({ staticDir: lateDir, serveStatic: true }));
    try {
      const beforeBuild = await late.request('/stocks/600519');
      assert.equal(beforeBuild.response.status, 404);
      assert.equal(beforeBuild.body.error.code, 'NOT_FOUND');

      await fs.mkdir(lateDir, { recursive: true });
      await fs.writeFile(path.join(lateDir, 'index.html'), '<!doctype html><title>late-dist</title>', 'utf8');

      const afterBuild = await late.request('/stocks/600519');
      assert.equal(afterBuild.response.status, 200);
      assert.match(afterBuild.response.headers.get('content-type'), /text\/html/);
      assert.match(afterBuild.text, /late-dist/);
    } finally {
      await late.close();
      await fs.rm(lateDir, { recursive: true, force: true });
    }
  });

  it('静态目录不存在时应用照常启动，未知路径返回 JSON 404', async () => {
    const missing = await startTestServer(createApp({
      staticDir: path.join(staticDir, 'no-such-dist'),
      serveStatic: true,
    }));
    try {
      const { response, body } = await missing.request('/stocks/600519');
      assert.equal(response.status, 404);
      assert.match(response.headers.get('content-type'), /application\/json/);
      assert.equal(body.error.code, 'NOT_FOUND');
    } finally {
      await missing.close();
    }
  });
});

describe('并发与确定性', () => {
  let ctx;
  let secondCtx;
  const endpoints = [
    '/api/health',
    '/api/stocks',
    '/api/stocks?query=%E9%93%B6%E8%A1%8C',
    '/api/stocks/600519?range=1Y',
    '/api/stocks/AAPL?range=1W',
    '/api/stocks/00700?range=3M',
  ];

  before(async () => {
    ctx = await startTestServer(createApp());
    secondCtx = await startTestServer(createApp());
  });
  after(async () => {
    await ctx.close();
    await secondCtx.close();
  });

  it('串行重复请求返回完全一致的字节', async () => {
    for (const pathname of endpoints) {
      const first = await ctx.request(pathname);
      const second = await ctx.request(pathname);
      assert.equal(first.text, second.text, pathname);
      assert.equal(first.response.status, 200, pathname);
    }
  });

  it('不同应用实例对同一请求产生相同结果', async () => {
    for (const pathname of endpoints) {
      const first = await ctx.request(pathname);
      const second = await secondCtx.request(pathname);
      assert.equal(first.text, second.text, pathname);
    }
  });

  it('48 个并发请求全部成功且内容与串行基线一致', async () => {
    const baseline = new Map();
    for (const pathname of endpoints) {
      baseline.set(pathname, (await ctx.request(pathname)).text);
    }

    const jobs = [];
    for (let round = 0; round < 8; round += 1) {
      for (const pathname of endpoints) {
        jobs.push(ctx.request(pathname).then((result) => ({ pathname, ...result })));
      }
    }
    const results = await Promise.all(jobs);
    assert.equal(results.length, 48);
    for (const result of results) {
      assert.equal(result.response.status, 200, result.pathname);
      assert.equal(result.text, baseline.get(result.pathname), result.pathname);
    }
  });

  it('客户端修改响应对象不会污染后续请求', async () => {
    const first = await ctx.request('/api/stocks/600519?range=1M');
    first.body.stock.price = -1;
    first.body.history[0].close = -1;

    const second = await ctx.request('/api/stocks/600519?range=1M');
    assert.equal(second.body.stock.price, 1685.2);
    assert.notEqual(second.body.history[0].close, -1);
  });

  it('列表响应在并发下保持固定顺序', async () => {
    const results = await Promise.all(
      Array.from({ length: 12 }, () => ctx.request('/api/stocks').then((result) => result.body)),
    );
    const reference = results[0].items.map((item) => item.symbol);
    for (const body of results) {
      assert.deepEqual(body.items.map((item) => item.symbol), reference);
      assert.equal(body.total, 12);
    }
  });
});
