/**
 * 生产 provider 真实链路验证：直接调用 backend/providers/tencent.js 的默认实例，
 * 记录 8 支 A 股报价与 600519/000001 日线，落 evidence/provider-probe.live.json。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ASTOCKS,
  providerInfo,
  fetchQuotes,
  fetchQuote,
  fetchHistory,
} from '../backend/providers/tencent.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const startedAt = new Date().toISOString();
const report = { startedAt, providerInfo, astocks: ASTOCKS, quotes: null, quoteOne: null, histories: {}, errors: [] };

try {
  const quotes = await fetchQuotes(ASTOCKS.map((stock) => stock.symbol));
  report.quotes = quotes.map((item) => ({
    symbol: item.stock.symbol,
    name: item.stock.name,
    price: item.stock.price,
    previousClose: item.stock.previousClose,
    open: item.stock.open,
    high: item.stock.high,
    low: item.stock.low,
    volume: item.stock.volume,
    marketCap: item.stock.marketCap,
    change: item.stock.change,
    changePercent: item.stock.changePercent,
    asOf: item.asOf,
    provider: item.provider,
  }));
  console.log('quotes', quotes.length);
} catch (error) {
  report.errors.push({ stage: 'fetchQuotes', code: error.code, message: error.message });
  console.error('fetchQuotes failed', error.code, error.message);
}

try {
  report.quoteOne = await fetchQuote('600519');
  console.log('quoteOne', report.quoteOne.stock.price, report.quoteOne.asOf);
} catch (error) {
  report.errors.push({ stage: 'fetchQuote', code: error.code, message: error.message });
}

for (const symbol of ['600519', '000001']) {
  try {
    const result = await fetchHistory(symbol);
    report.histories[symbol] = {
      provider: result.provider,
      asOf: result.asOf,
      points: result.history.length,
      first: result.history[0],
      last: result.history.at(-1),
    };
    console.log('history', symbol, result.history.length, result.history.at(-1));
  } catch (error) {
    report.errors.push({ stage: 'fetchHistory:' + symbol, code: error.code, message: error.message });
    console.error('history failed', symbol, error.code, error.message);
  }
}

report.finishedAt = new Date().toISOString();
await fs.writeFile(path.join(HERE, 'provider-probe.live.json'), JSON.stringify(report, null, 2), 'utf8');
console.log('errors', report.errors.length);
