/**
 * live 测试夹具：FakeProvider + 临时数据库目录，全程离线。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const FAKE_ASTOCKS = Object.freeze([
  {
    symbol: '600519',
    name: '贵州茅台',
    exchange: 'SSE',
    sector: '白酒',
    currency: 'CNY',
    description: '贵州茅台酒股份有限公司',
  },
  {
    symbol: '000001',
    name: '平安银行',
    exchange: 'SZSE',
    sector: '银行',
    currency: 'CNY',
    description: '平安银行股份有限公司',
  },
]);

const QUOTE_VALUES = {
  '600519': {
    price: 1485,
    previousClose: 1481.78,
    open: 1477.02,
    high: 1485,
    low: 1466,
    volume: 2983400,
    marketCap: 1856371000000,
    change: 3.22,
    changePercent: 0.22,
  },
  '000001': {
    price: 12.1,
    previousClose: 12.11,
    open: 12.11,
    high: 12.16,
    low: 12.05,
    volume: 96696900,
    marketCap: 234812000000,
    change: -0.01,
    changePercent: -0.08,
  },
};

function tradingDates(length) {
  const dates = [];
  const cursor = new Date(Date.UTC(2026, 11, 3));
  while (dates.length < length) {
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) {
      dates.push(cursor.toISOString().slice(0, 10));
    }
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return dates.reverse();
}

export function createFakeProvider(options = {}) {
  const astocks = options.astocks ?? FAKE_ASTOCKS.map((stock) => ({ ...stock }));
  const quoteAsOf = options.quoteAsOf === undefined ? '2026-12-03T16:14:33+08:00' : options.quoteAsOf;
  const historyLength = options.historyLength ?? 320;
  const quoteOverrides = options.quoteOverrides ?? {};
  const omitQuotes = new Set(options.omitQuotes ?? []);
  const dates = tradingDates(historyLength);

  const state = {
    quoteCalls: 0,
    historyCalls: [],
    quoteFailure: null,
    historyFailure: null,
    hold: null,
  };

  function holdNext() {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    state.hold = gate;
    return () => {
      state.hold = null;
      release();
    };
  }

  async function passGate() {
    if (state.hold) {
      await state.hold;
    }
  }

  const provider = {
    providerInfo: {
      id: 'tencent',
      name: '腾讯财经',
      quoteUrl: 'https://qt.gtimg.cn',
      historyUrl: 'https://web.ifzq.gtimg.cn',
    },
    ASTOCKS: astocks,
    state,

    holdNext,
    failQuotes(error) {
      state.quoteFailure = error ?? Object.assign(new Error('上游报价失败'), { code: 'PROVIDER_NETWORK_ERROR' });
    },
    failHistory(error) {
      state.historyFailure = error ?? Object.assign(new Error('上游日线失败'), { code: 'PROVIDER_EMPTY_HISTORY' });
    },
    clearFailures() {
      state.quoteFailure = null;
      state.historyFailure = null;
    },

    async fetchQuotes(symbols) {
      state.quoteCalls += 1;
      await passGate();
      if (state.quoteFailure) {
        throw state.quoteFailure;
      }
      const wanted = new Set(symbols);
      return astocks
        .filter((stock) => wanted.has(stock.symbol) && !omitQuotes.has(stock.symbol))
        .map((stock) => ({
          stock: { ...stock, ...QUOTE_VALUES[stock.symbol], ...(quoteOverrides[stock.symbol] ?? {}) },
          asOf: quoteAsOf,
          provider: 'tencent',
        }));
    },

    async fetchQuote(symbol) {
      const [entry] = await provider.fetchQuotes([symbol]);
      if (!entry) {
        throw Object.assign(new Error('没有有效报价'), { code: 'PROVIDER_EMPTY_QUOTE' });
      }
      return entry;
    },

    async fetchHistory(symbol) {
      state.historyCalls.push(symbol);
      await passGate();
      if (state.historyFailure) {
        throw state.historyFailure;
      }
      const base = symbol === '600519' ? 1400 : 11;
      const last = quoteOverrides[symbol]?.price ?? QUOTE_VALUES[symbol]?.price ?? base;
      const step = (last - base) / Math.max(1, dates.length - 1);
      return {
        history: dates.map((date, index) => ({
          date,
          close: Math.round((base + step * index) * 100) / 100,
        })),
        asOf: dates.at(-1),
        provider: 'tencent',
      };
    },
  };

  return provider;
}

export function tempDatabase() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'qinghe-live-'));
  return {
    file: path.join(dir, 'qinghe.sqlite'),
    remove: () => rmSync(dir, { recursive: true, force: true }),
  };
}

export function nextTick(ms = 0) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
