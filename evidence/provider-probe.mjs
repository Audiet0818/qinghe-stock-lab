/**
 * 腾讯财经公开接口真实探测（一次性脚本，产出 evidence/provider-probe.*）。
 * 用法: node evidence/provider-probe.mjs
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EVIDENCE = HERE;
const QUOTE_URL = 'https://qt.gtimg.cn/q=sh600519,sz000001';
const HISTORY_URL = 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=sh600519,day,,,320,qf';

const startedAt = new Date().toISOString();

async function getText(url, encoding) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36',
        Referer: 'https://gu.qq.com/',
        Accept: '*/*',
      },
    });
    const buffer = Buffer.from(await response.arrayBuffer());
    const text = new TextDecoder(encoding).decode(buffer);
    return { status: response.status, headers: Object.fromEntries(response.headers), bytes: buffer.length, text };
  } finally {
    clearTimeout(timer);
  }
}

const out = { startedAt, quote: null, history: null, errors: [] };

try {
  const quote = await getText(QUOTE_URL, 'gb18030');
  out.quote = { url: QUOTE_URL, status: quote.status, bytes: quote.bytes, text: quote.text, fetchedAt: new Date().toISOString() };
  await fs.writeFile(path.join(EVIDENCE, 'provider-probe.quote.txt'), quote.text, 'utf8');
  console.log('QUOTE status', quote.status, 'bytes', quote.bytes);
  console.log(quote.text);
} catch (error) {
  out.errors.push({ stage: 'quote', message: String(error && error.message || error) });
  console.error('QUOTE ERROR', error.message);
}

try {
  const history = await getText(HISTORY_URL, 'utf-8');
  out.history = { url: HISTORY_URL, status: history.status, bytes: history.bytes, text: history.text, fetchedAt: new Date().toISOString() };
  await fs.writeFile(path.join(EVIDENCE, 'provider-probe.history.json'), history.text, 'utf8');
  console.log('HISTORY status', history.status, 'bytes', history.bytes);
  console.log(history.text.slice(0, 600));
} catch (error) {
  out.errors.push({ stage: 'history', message: String(error && error.message || error) });
  console.error('HISTORY ERROR', error.message);
}

out.finishedAt = new Date().toISOString();
await fs.writeFile(path.join(EVIDENCE, 'provider-probe.json'), JSON.stringify(out, null, 2), 'utf8');
