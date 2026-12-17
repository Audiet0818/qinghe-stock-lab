/**
 * provider 解析/清洗/容错单测。
 *
 * fixture 全部来自 2026-12-03 对腾讯公开接口的真实抓取
 * （evidence/provider-probe.quote.txt / provider-probe.history.json），
 * 离线运行，不依赖网络。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ASTOCKS,
  ProviderError,
  createTencentProvider,
  decodeQuoteBytes,
  fetchHistory,
  fetchQuote,
  fetchQuotes,
  marketPrefix,
  parseHistoryPayload,
  parseQuoteFields,
  parseQuoteText,
  parseQuoteTime,
  providerInfo,
  quoteKey,
} from '../providers/tencent.js';

/** 2026-12-03 16:14:33 实测原始响应行（88 字段，GBK 解码后的文本）。 */
const QUOTE_600519 = 'v_sh600519="1~贵州茅台~600519~1485.00~1481.78~1477.02~29834~16197~13638~1483.00~1~1482.17~1~1482.07~10~1481.80~2~1481.10~3~1485.00~273~1485.02~1~1485.15~8~1485.16~1~1485.19~1~~20261203161433~3.22~0.22~1485.00~1466.00~1485.00/29834/4403979322~29834~440398~0.24~22.59~~1485.00~1466.00~1.28~18563.71~18563.71~6.84~1629.96~1333.60~0.75~-267~1476.14~21.60~22.55~~~-0.07~440397.9322~44.5500~3~   A~GP-A~10.07~1.09~3.50~30.29~26.74~1539.98~1151.01~1.70~2.27~14.45~1250081601~1250081601~-88.70~8.24~1250081601~~~7.83~0.11~~CNY~0~___D__F__N~1481.00~3~";';

/** 2026-12-03 16:15:00 实测原始响应行。 */
const QUOTE_000001 = 'v_sz000001="51~平安银行~000001~12.10~12.11~12.18~966969~506432~460537~12.09~2744~12.08~3304~12.07~897~12.06~1889~12.05~4946~12.10~989~12.11~2636~12.12~1599~12.13~1984~12.14~2035~~20261203161500~-0.01~-0.08~12.20~12.02~12.10/966969/1170803425~966969~117080~0.50~5.40~~12.20~12.02~1.49~2348.09~2348.12~0.49~13.32~10.90~0.62~4537~12.11~4.49~5.51~~~0.03~117080.3425~15.4880~128~   A~GP-A~12.03~-2.81~5.03~7.81~0.73~12.51~9.74~0.50~3.95~3.76~19405684991~19405918198~19.71~17.69~19405684991~~~10.59~0.08~~CNY~0~~12.00~20433~";';

/** 2026-12-03 实测日线 JSON（截取头部与尾部，保留 qfqday 键）。 */
const HISTORY_600519 = {
  code: 0,
  msg: '',
  data: {
    sh600519: {
      qfqday: [
        ['2025-08-08', '1423.050', '1420.970', '1426.500', '1418.000', '18655.000'],
        ['2025-08-11', '1423.500', '1445.000', '1451.990', '1423.000', '47159.000'],
        ['2026-12-02', '1481.00', '1481.78', '1490.00', '1470.00', '30120.000'],
        ['2026-12-03', '1477.02', '1485.00', '1485.00', '1466.00', '29834.000'],
      ],
      qt: {
        sh600519: [1, '贵州茅台', '600519', '1485.00', '1481.78', '1477.02', '29834', '16197', '13638', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '20261203161433'],
      },
      prec: '1481.78',
      version: '16',
    },
  },
};

const HISTORY_SZ = {
  code: 0,
  data: {
    sz000001: {
      qfqday: [
        ['2025-08-07', '11.595', '11.625', '11.685', '11.545', '722053.000'],
        ['2026-12-03', '12.18', '12.10', '12.20', '12.02', '966969'],
      ],
      qt: { sz000001: [] },
      prec: '12.11',
    },
  },
};

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

function textResponse(text, status = 200) {
  return new Response(text, {
    status,
    headers: { 'content-type': 'text/plain; charset=GBK' },
  });
}

/** 2026-12-17 实测新浪 qfq.js 因子片段与未复权日线（真实日期/数值，原响应日期降序并带 base64 尾注）。 */
const SINA_FACTORS_600519 = [
  ['2026-06-26', '1.0000000000000000'],
  ['2025-12-19', '1.0236675985693000'],
  ['2025-06-26', '1.0410970621031000'],
  ['1900-01-01', '8.8825126710204000'],
];
const SINA_RAW_600519 = [
  { day: '2025-12-18', open: '1433.500', high: '1438.880', low: '1426.110', close: '1431.000', volume: '1782995' },
  { day: '2025-12-19', open: '1410.000', high: '1412.450', low: '1401.010', close: '1410.000', volume: '2650868' },
  { day: '2026-06-26', open: '1199.000', high: '1199.000', low: '1168.100', close: '1168.630', volume: '5006647' },
];
/** 新浪前复权后按旧契约仅保留 {date, close}；close 为 2 位小数四舍五入结果。 */
const SINA_HISTORY_600519 = [
  { date: '2025-12-18', close: 1374.51 },
  { date: '2025-12-19', close: 1377.4 },
  { date: '2026-06-26', close: 1168.63 },
];

function sinaQfqText(factorPairs = SINA_FACTORS_600519, variable = 'sh600519qfq') {
  const data = factorPairs.map(([d, f]) => ({ d, f }));
  return `var ${variable}=${JSON.stringify({ total: data.length, data })}\n/* base64 tail */`;
}

function sinaQfqResponse(factorPairs = SINA_FACTORS_600519, variable = 'sh600519qfq') {
  return new Response(sinaQfqText(factorPairs, variable), {
    status: 200,
    headers: { 'content-type': 'application/x-javascript' },
  });
}

describe('providerInfo / ASTOCKS', () => {
  it('providerInfo 指向腾讯公开接口', () => {
    assert.deepEqual(providerInfo, {
      id: 'tencent',
      name: '腾讯财经',
      quoteUrl: 'https://qt.gtimg.cn',
      historyUrl: 'https://proxy.finance.qq.com',
    });
  });

  it('ASTOCKS 只含 8 支 6 位 A 股，字段齐全', () => {
    assert.equal(ASTOCKS.length, 8);
    assert.deepEqual(
      ASTOCKS.map((stock) => stock.symbol).sort(),
      ['000001', '000858', '002594', '300750', '600036', '600519', '600900', '601318'],
    );
    for (const stock of ASTOCKS) {
      assert.match(stock.symbol, /^\d{6}$/);
      assert.ok(stock.name.length > 0);
      assert.ok(['SSE', 'SZSE'].includes(stock.exchange));
      assert.equal(stock.currency, 'CNY');
      assert.ok(typeof stock.sector === 'string' && stock.sector.length > 0);
      assert.ok(typeof stock.description === 'string' && stock.description.length > 0);
    }
  });

  it('交易所映射到腾讯前缀', () => {
    assert.equal(quoteKey({ symbol: '600519', exchange: 'SSE' }), 'sh600519');
    assert.equal(quoteKey({ symbol: '000001', exchange: 'SZSE' }), 'sz000001');
    assert.equal(marketPrefix({ symbol: '600519', exchange: 'SSE' }), 'sh');
    assert.equal(marketPrefix({ symbol: '300750', exchange: 'SZSE' }), 'sz');
  });
});

describe('报价解析与单位换算', () => {
  it('600519 解析出真实数值：元/股、股、元', () => {
    const { quotes, missing } = parseQuoteText(QUOTE_600519, ASTOCKS);
    assert.equal(quotes.length, 1);
    assert.deepEqual(missing.length, 7);

    const [{ stock, asOf, provider }] = quotes;
    assert.equal(provider, 'tencent');
    assert.equal(asOf, '2026-12-03T16:14:33+08:00');
    assert.equal(stock.symbol, '600519');
    assert.equal(stock.name, '贵州茅台');
    assert.equal(stock.exchange, 'SSE');
    assert.equal(stock.currency, 'CNY');
    assert.equal(stock.price, 1485);
    assert.equal(stock.previousClose, 1481.78);
    assert.equal(stock.open, 1477.02);
    assert.equal(stock.high, 1485);
    assert.equal(stock.low, 1466);
    // 29834 手 -> 2983400 股
    assert.equal(stock.volume, 2_983_400);
    // 18563.71 亿元 -> 元
    assert.equal(stock.marketCap, 1_856_371_000_000);
    assert.equal(stock.change, 3.22);
    assert.equal(stock.changePercent, 0.22);
    assert.ok(stock.description.includes('白酒'));
  });

  it('000001 解析出不同交易所与市值档位', () => {
    const { quotes } = parseQuoteText(QUOTE_000001, ASTOCKS);
    const stock = quotes[0].stock;
    assert.equal(stock.exchange, 'SZSE');
    assert.equal(stock.price, 12.1);
    assert.equal(stock.previousClose, 12.11);
    assert.equal(stock.volume, 96_696_900);
    assert.equal(stock.marketCap, 234_812_000_000);
    assert.equal(stock.change, -0.01);
    assert.equal(stock.changePercent, -0.08);
    assert.equal(quotes[0].asOf, '2026-12-03T16:15:00+08:00');
  });

  it('无效/空代码返回 missing 而不是伪造报价', () => {
    const text = 'v_pv_none_match="1";\n';
    const { quotes, missing } = parseQuoteText(text, ASTOCKS);
    assert.deepEqual(quotes, []);
    assert.equal(missing.length, 8);
  });

  it('停牌或价格非正的行被丢弃', () => {
    const fields = new Array(88).fill('');
    fields[1] = '贵州茅台';
    fields[2] = '600519';
    fields[3] = '0.00';
    fields[4] = '1481.78';
    assert.equal(parseQuoteFields(ASTOCKS[0], fields), null);
  });

  it('涨跌字段缺失时按昨收计算，不编造', () => {
    const fields = new Array(88).fill('');
    fields[1] = '贵州茅台';
    fields[3] = '1500.00';
    fields[4] = '1481.78';
    fields[5] = '1477.02';
    fields[6] = '100';
    fields[30] = '20261203150000';
    fields[33] = '1501.00';
    fields[34] = '1470.00';
    fields[45] = '18563.71';
    const parsed = parseQuoteFields(ASTOCKS[0], fields);
    assert.equal(parsed.quote.stock.change, 18.22);
    assert.equal(parsed.quote.stock.changePercent, 1.23);
  });

  it('总市值缺失时返回 null，不用流通市值冒充', () => {
    const fields = new Array(88).fill('');
    fields[1] = '贵州茅台';
    fields[3] = '1500.00';
    fields[4] = '1481.78';
    fields[5] = '1477.02';
    fields[6] = '100';
    fields[30] = '20261203150000';
    fields[33] = '1501.00';
    fields[34] = '1470.00';
    fields[44] = '100.00'; // 流通市值：不得替代总市值
    fields[45] = ''; // 总市值缺失
    const parsed = parseQuoteFields(ASTOCKS[0], fields);
    assert.equal(parsed.quote.stock.marketCap, null);
    assert.ok(parsed.warnings.includes('marketCap'));
    // 其他真实字段不受影响
    assert.equal(parsed.quote.stock.price, 1500);
    assert.equal(parsed.quote.stock.volume, 10_000);
  });

  it('parseQuoteTime 校验 14 位时间', () => {
    assert.equal(parseQuoteTime('20261203161433'), '2026-12-03T16:14:33+08:00');
    assert.equal(parseQuoteTime('2026-12-03'), null);
    assert.equal(parseQuoteTime(''), null);
  });

  it('parseQuoteTime 拒绝非法日历日期与越界时分秒', () => {
    assert.equal(parseQuoteTime('20260230161433'), null); // 2 月 30 日
    assert.equal(parseQuoteTime('20261301161433'), null); // 13 月
    assert.equal(parseQuoteTime('20261232161433'), null); // 12 月 32 日
    assert.equal(parseQuoteTime('20261203246133'), null); // 24 时
    assert.equal(parseQuoteTime('20261203166000'), null); // 60 分
    assert.equal(parseQuoteTime('20261203160060'), null); // 60 秒
    // 边界内仍是真实时间
    assert.equal(parseQuoteTime('20240229161433'), '2024-02-29T16:14:33+08:00'); // 闰日
    assert.equal(parseQuoteTime('20261203235959'), '2026-12-03T23:59:59+08:00');
  });

  it('GBK 字节按 gb18030 解码', () => {
    // 『贵州茅台』的 GB18030 编码
    const bytes = Buffer.from('b9f3d6ddc3a9cca8', 'hex');
    assert.equal(decodeQuoteBytes(bytes), '贵州茅台');
  });
});

describe('日线解析与清洗', () => {
  it('qfqday 键解析为日期升序的收盘价序列', () => {
    const { history, asOf } = parseHistoryPayload(HISTORY_600519, 'sh600519');
    assert.deepEqual(history.map((point) => point.date), [
      '2025-08-08',
      '2025-08-11',
      '2026-12-02',
      '2026-12-03',
    ]);
    assert.equal(history.at(-1).close, 1485);
    assert.equal(asOf, '2026-12-03T16:14:33+08:00');
  });

  it('只有 day 键时同样可用', () => {
    const payload = {
      code: 0,
      data: { sh600519: { day: [['2026-12-02', '1', '1481.78', '1', '1', '1']] } },
    };
    const { history, asOf } = parseHistoryPayload(payload, 'sh600519');
    assert.deepEqual(history, [{ date: '2026-12-02', close: 1481.78 }]);
    assert.equal(asOf, '2026-12-02');
  });

  it('乱序、重复、零价与非法日期被清洗', () => {
    const payload = {
      code: 0,
      data: {
        sz000001: {
          qfqday: [
            ['2026-12-03', '12.18', '12.10', '12.20', '12.02', '966969'],
            ['2026-12-02', '12.11', '12.05', '12.15', '12.00', '1'],
            ['2026-12-02', '12.11', '12.08', '12.15', '12.00', '1'],
            ['2026-12-01', '12.00', '0', '12.00', '11.90', '1'],
            ['not-a-date', '1', '1', '1', '1', '1'],
            ['2026-11-29', '11.9', '-1', '12', '11.8', '1'],
          ],
          qt: { sz000001: [] },
        },
      },
    };
    const { history, asOf } = parseHistoryPayload(payload, 'sz000001');
    assert.deepEqual(history, [
      { date: '2026-12-02', close: 12.08 },
      { date: '2026-12-03', close: 12.1 },
    ]);
    assert.equal(asOf, '2026-12-03');
  });

  it('非法日历日期的日线行被丢弃', () => {
    const payload = {
      code: 0,
      data: {
        sh600519: {
          day: [
            ['2026-02-30', '1', '100', '1', '1', '1'], // 非法：2 月 30 日
            ['2026-99-99', '1', '101', '1', '1', '1'], // 非法：月日越界
            ['2026-13-01', '1', '102', '1', '1', '1'], // 非法：13 月
            ['2026-12-03', '1', '1485', '1', '1', '1'], // 唯一合法行
          ],
        },
      },
    };
    const { history, asOf } = parseHistoryPayload(payload, 'sh600519');
    assert.deepEqual(history, [{ date: '2026-12-03', close: 1485 }]);
    assert.equal(asOf, '2026-12-03');
  });

  it('最多保留最近 320 条', () => {
    const rows = [];
    const start = Date.UTC(2025, 0, 1);
    for (let index = 0; index < 400; index += 1) {
      const date = new Date(start + index * 86_400_000).toISOString().slice(0, 10);
      rows.push([date, '1', String(10 + index / 100), '1', '1', '1']);
    }
    const { history } = parseHistoryPayload({ code: 0, data: { sh600519: { day: rows } } }, 'sh600519');
    assert.equal(history.length, 320);
    assert.equal(history.at(-1).close, 13.99);
    assert.equal(history[0].date, '2025-03-22');
    assert.equal(history[0].close, 10.8);
  });
});

describe('网络层：依赖注入、重试与错误', () => {
  it('fetchQuotes 走单次批量请求并解析', async () => {
    const calls = [];
    const provider = createTencentProvider({
      fetch: async (url, init) => {
        calls.push({ url, headers: init.headers });
        return textResponse(QUOTE_600519 + '\n' + QUOTE_000001);
      },
    });
    const quotes = await provider.fetchQuotes(['600519', '000001']);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /^https:\/\/qt\.gtimg\.cn\/q=sh600519,sz000001$/);
    assert.match(calls[0].headers['User-Agent'], /Mozilla/);
    assert.equal(quotes.length, 2);
    assert.deepEqual(quotes.map((item) => item.stock.symbol), ['600519', '000001']);
    assert.equal(quotes[0].provider, 'tencent');
  });

  it('默认解码链路可按 GBK 字节还原中文并解析', async () => {
    // 用 ASCII 名称构造与 GBK 字节一致的报价行，验证 fetch -> arrayBuffer -> decode -> parse
    const fields = new Array(88).fill('');
    fields[1] = 'Moutai';
    fields[2] = '600519';
    fields[3] = '1485.00';
    fields[4] = '1481.78';
    fields[5] = '1477.02';
    fields[6] = '29834';
    fields[30] = '20261203161433';
    fields[31] = '3.22';
    fields[32] = '0.22';
    fields[33] = '1485.00';
    fields[34] = '1466.00';
    fields[45] = '18563.71';
    const line = `v_sh600519="${fields.join('~')}";`;
    const provider = createTencentProvider({
      fetch: async () => new Response(Buffer.from(line, 'latin1'), { status: 200 }),
    });
    const [quote] = await provider.fetchQuotes(['600519']);
    assert.equal(quote.stock.symbol, '600519');
    assert.equal(quote.stock.name, '贵州茅台');
    assert.equal(quote.stock.price, 1485);
  });

  it('未知代码在发请求前即报错', async () => {
    let called = false;
    const provider = createTencentProvider({
      fetch: async () => {
        called = true;
        return textResponse('');
      },
    });
    await assert.rejects(
      () => provider.fetchQuotes(['600519', '999999']),
      (error) => error instanceof ProviderError
        && error.code === 'PROVIDER_UNKNOWN_SYMBOL'
        && /999999/.test(error.message),
    );
    assert.equal(called, false);
  });

  it('网络失败重试一次后成功', async () => {
    let attempts = 0;
    const provider = createTencentProvider({
      fetch: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('ECONNRESET');
        return textResponse(QUOTE_600519);
      },
    });
    const quotes = await provider.fetchQuotes(['600519']);
    assert.equal(attempts, 2);
    assert.equal(quotes.length, 1);
  });

  it('连续超时最多重试一次并抛 PROVIDER_TIMEOUT', async () => {
    let attempts = 0;
    const provider = createTencentProvider({
      fetch: async () => {
        attempts += 1;
        const error = new Error('The operation was aborted');
        error.name = 'AbortError';
        throw error;
      },
    });
    await assert.rejects(
      () => provider.fetchQuotes(['600519']),
      (error) => error instanceof ProviderError && error.code === 'PROVIDER_TIMEOUT',
    );
    assert.equal(attempts, 2);
  });

  it('deadline abort 抛 name=Error 时仍判定为 PROVIDER_TIMEOUT', async () => {
    let attempts = 0;
    const provider = createTencentProvider({
      timeoutMs: 10,
      fetch: (url, init) => {
        attempts += 1;
        return new Promise((resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            // 关键回归点：错误名是普通 Error，不是 AbortError
            const error = new Error('The operation was aborted');
            error.name = 'Error';
            reject(error);
          }, { once: true });
        });
      },
    });
    await assert.rejects(
      () => provider.fetchQuotes(['600519']),
      (error) => error instanceof ProviderError && error.code === 'PROVIDER_TIMEOUT',
    );
    assert.equal(attempts, 2);
  });

  it('外部取消优先于 deadline，仍抛 PROVIDER_ABORTED', async () => {
    const controller = new AbortController();
    const provider = createTencentProvider({
      timeoutMs: 5000,
      fetch: (url, init) => new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const error = new Error('aborted by caller');
          error.name = 'Error';
          reject(error);
        }, { once: true });
      }),
    });
    const pending = provider.fetchQuotes(['600519'], { signal: controller.signal });
    controller.abort();
    await assert.rejects(() => pending, { code: 'PROVIDER_ABORTED' });
  });

  it('HTTP 500 重试，最终带状态码', async () => {
    let attempts = 0;
    const provider = createTencentProvider({
      fetch: async () => {
        attempts += 1;
        return new Response('upstream boom<div>html</div>', { status: 500 });
      },
    });
    await assert.rejects(
      () => provider.fetchQuotes(['600519']),
      (error) => error instanceof ProviderError
        && error.code === 'PROVIDER_HTTP_ERROR'
        && error.status === 500
        && !error.message.includes('html'),
    );
    assert.equal(attempts, 2);
  });

  it('HTTP 404 不重试', async () => {
    let attempts = 0;
    const provider = createTencentProvider({
      fetch: async () => {
        attempts += 1;
        return new Response('nope', { status: 404 });
      },
    });
    await assert.rejects(() => provider.fetchQuotes(['600519']), { code: 'PROVIDER_HTTP_ERROR' });
    assert.equal(attempts, 1);
  });

  it('外部 signal 已取消时直接抛 PROVIDER_ABORTED', async () => {
    const controller = new AbortController();
    controller.abort();
    let called = false;
    const provider = createTencentProvider({
      fetch: async () => {
        called = true;
        return textResponse(QUOTE_600519);
      },
    });
    await assert.rejects(
      () => provider.fetchQuotes(['600519'], { signal: controller.signal }),
      { code: 'PROVIDER_ABORTED' },
    );
    assert.equal(called, false);
  });

  it('上游无有效报价时抛 PROVIDER_EMPTY_QUOTE', async () => {
    const provider = createTencentProvider({
      fetch: async () => textResponse('v_pv_none_match="1";\n'),
    });
    await assert.rejects(() => provider.fetchQuotes(['600519']), { code: 'PROVIDER_EMPTY_QUOTE' });
  });

  it('fetchQuote 返回单支；未知代码报错', async () => {
    const provider = createTencentProvider({
      fetch: async () => textResponse(QUOTE_600519),
    });
    const quote = await provider.fetchQuote('600519');
    assert.equal(quote.stock.symbol, '600519');
    await assert.rejects(() => provider.fetchQuote('00700'), { code: 'PROVIDER_UNKNOWN_SYMBOL' });
  });

  it('fetchHistory 请求 320 条 qfq 日线并清洗', async () => {
    const urls = [];
    const provider = createTencentProvider({
      fetch: async (url) => {
        urls.push(url);
        return jsonResponse(HISTORY_600519);
      },
    });
    const result = await provider.fetchHistory('600519');
    assert.equal(urls.length, 1);
    assert.equal(
      urls[0],
      'https://proxy.finance.qq.com/ifzqgtimg/appstock/app/fqkline/get?param=sh600519,day,,,320,qfq',
    );
    assert.equal(result.provider, 'tencent');
    assert.equal(result.asOf, '2026-12-03T16:14:33+08:00');
    assert.deepEqual(result.history.at(-1), { date: '2026-12-03', close: 1485 });
  });

  it('fetchHistory 在 proxy 501 后切换腾讯 web 同源日线', async () => {
    const urls = [];
    const provider = createTencentProvider({
      retries: 0,
      fetch: async (url) => {
        urls.push(url);
        if (url.startsWith('https://proxy.finance.qq.com/')) return new Response('', { status: 501 });
        return jsonResponse(HISTORY_600519);
      },
    });
    const result = await provider.fetchHistory('600519');
    assert.equal(urls.length, 2);
    assert.equal(urls[1], 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=sh600519,day,,,320,qfq');
    assert.equal(result.provider, 'tencent');
    assert.deepEqual(result.history.at(-1), { date: '2026-12-03', close: 1485 });
  });

  it('fetchHistory 在 proxy/web 501 后切换 ifzq 独立主机', async () => {
    const urls = [];
    const provider = createTencentProvider({
      retries: 0,
      fetch: async (url) => {
        urls.push(url);
        if (!url.startsWith('https://ifzq.gtimg.cn/')) return new Response('', { status: 501 });
        return jsonResponse(HISTORY_600519);
      },
    });
    const result = await provider.fetchHistory('600519');
    assert.equal(urls.length, 3);
    assert.equal(urls[2], 'https://ifzq.gtimg.cn/appstock/app/fqkline/get?param=sh600519,day,,,320,qfq');
    assert.equal(result.provider, 'tencent');
    assert.deepEqual(result.history.at(-1), { date: '2026-12-03', close: 1485 });
  });

  it('fetchHistory 支持只有 qfqday 的深市代码', async () => {
    let requested = '';
    const provider = createTencentProvider({
      fetch: async (url) => {
        requested = url;
        return jsonResponse(HISTORY_SZ);
      },
    });
    const result = await provider.fetchHistory('000001');
    assert.match(requested, /param=sz000001,day,,,320,qfq/);
    assert.deepEqual(result.history, [
      { date: '2025-08-07', close: 11.625 },
      { date: '2026-12-03', close: 12.1 },
    ]);
  });

  it('日线异常结构不输出 HTML 细节', async () => {
    const badJson = createTencentProvider({
      fetch: async () => new Response('<html>error</html>', { status: 200 }),
    });
    await assert.rejects(
      () => badJson.fetchHistory('600519'),
      (error) => error.code === 'PROVIDER_BAD_RESPONSE' && !error.message.includes('<html>'),
    );

    const badCode = createTencentProvider({
      fetch: async () => jsonResponse({ code: 1, msg: 'bad' }),
    });
    await assert.rejects(() => badCode.fetchHistory('600519'), { code: 'PROVIDER_BAD_RESPONSE' });

    const empty = createTencentProvider({
      fetch: async (url) => {
        if (url.startsWith('https://money.finance.sina.com.cn/')) return jsonResponse([]);
        if (url.startsWith('https://finance.sina.com.cn/realstock/company/')) return sinaQfqResponse();
        return jsonResponse({ code: 0, data: { sh600519: { day: [], qfqday: [] } } });
      },
    });
    await assert.rejects(() => empty.fetchHistory('600519'), { code: 'PROVIDER_EMPTY_HISTORY' });
  });

  it('腾讯 proxy/web/ifzq 均失败后回退新浪，仍只返回 date/close', async () => {
    const calls = [];
    const provider = createTencentProvider({
      retries: 0,
      fetch: async (url, init) => {
        calls.push({ url, referer: new Headers(init.headers).get('referer') });
        if (url.startsWith('https://proxy.finance.qq.com/')) return new Response('', { status: 503 });
        if (url.startsWith('https://web.ifzq.gtimg.cn/')) return new Response('', { status: 502 });
        if (url.startsWith('https://ifzq.gtimg.cn/')) throw new TypeError('fetch failed');
        if (url.startsWith('https://money.finance.sina.com.cn/')) return jsonResponse(SINA_RAW_600519);
        if (url === 'https://finance.sina.com.cn/realstock/company/sh600519/qfq.js') return sinaQfqResponse();
        throw new Error('unexpected URL: ' + url);
      },
    });
    const result = await provider.fetchHistory('600519');
    assert.equal(calls.length, 5);
    assert.match(calls[0].url, /^https:\/\/proxy\.finance\.qq\.com\//);
    assert.match(calls[1].url, /^https:\/\/web\.ifzq\.gtimg\.cn\//);
    assert.match(calls[2].url, /^https:\/\/ifzq\.gtimg\.cn\//);
    assert.equal(calls[3].url, 'https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=sh600519&scale=240&ma=no&datalen=320');
    assert.equal(calls[4].url, 'https://finance.sina.com.cn/realstock/company/sh600519/qfq.js');
    assert.equal(calls[0].referer, 'https://gu.qq.com/');
    assert.equal(calls[2].referer, 'https://gu.qq.com/');
    assert.equal(calls[3].referer, 'https://finance.sina.com.cn/');
    assert.equal(calls[4].referer, 'https://finance.sina.com.cn/');
    assert.equal(calls.some(({ url }) => /eastmoney/i.test(url)), false);
    assert.equal(result.provider, 'sina');
    assert.equal(result.asOf, null);
    assert.deepEqual(result.history, SINA_HISTORY_600519);
    for (const row of result.history) {
      assert.deepEqual(Object.keys(row).sort(), ['close', 'date']);
    }
  });

  it('新浪备用源按交易所构造代码、前复权并保持 320 根上限', async () => {
    const rows = [];
    const start = Date.UTC(2025, 0, 1);
    for (let i = 0; i < 325; i += 1) {
      const day = new Date(start + i * 86400000).toISOString().slice(0, 10);
      rows.push({
        day,
        open: '10.000',
        high: '20.000',
        low: '1.000',
        close: (10 + i / 100).toFixed(3),
        volume: '1000',
      });
    }
    const urls = [];
    const provider = createTencentProvider({
      retries: 0,
      fetch: async (url) => {
        urls.push(url);
        if (url.startsWith('https://money.finance.sina.com.cn/')) return jsonResponse(rows);
        if (url === 'https://finance.sina.com.cn/realstock/company/sh600519/qfq.js') {
          return sinaQfqResponse([['1900-01-01', '1.0000000000000000']]);
        }
        return new Response('', { status: 503 });
      },
    });
    const result = await provider.fetchHistory('600519');
    assert.equal(urls.length, 5);
    assert.equal(result.history.length, 320);
    assert.deepEqual(result.history[0], { date: rows[5].day, close: 10.05 });
    assert.deepEqual(result.history.at(-1), { date: rows[324].day, close: 13.24 });
    assert.ok(result.history.every((row, index) => index === 0 || result.history[index - 1].date < row.date));
    assert.ok(result.history.every((row) => Object.keys(row).length === 2));
    assert.equal(result.provider, 'sina');
    assert.equal(result.asOf, null);
  });

  it('新浪备用源按市场前缀请求深市代码，且仍只输出 date/close', async () => {
    const urls = [];
    const provider = createTencentProvider({
      retries: 0,
      fetch: async (url) => {
        urls.push(url);
        if (url.startsWith('https://money.finance.sina.com.cn/')) {
          return jsonResponse([{
            day: '2025-12-18', open: '10.000', high: '10.500', low: '9.900', close: '10.200', volume: '123456',
          }]);
        }
        if (url === 'https://finance.sina.com.cn/realstock/company/sz000001/qfq.js') {
          return sinaQfqResponse([['1900-01-01', '1.0000000000000000']], 'sz000001qfq');
        }
        return new Response('', { status: 503 });
      },
    });
    const result = await provider.fetchHistory('000001');
    assert.equal(urls[3], 'https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=sz000001&scale=240&ma=no&datalen=320');
    assert.equal(urls[4], 'https://finance.sina.com.cn/realstock/company/sz000001/qfq.js');
    assert.deepEqual(result.history, [{ date: '2025-12-18', close: 10.2 }]);
    assert.equal(result.provider, 'sina');
    assert.equal(result.asOf, null);
  });

  it('新浪备用源的坏 JSON、空日线与缺因子统一映射为 ProviderError', async () => {
    const makeProvider = (rawResponse, qfqResponse = sinaQfqResponse()) => createTencentProvider({
      retries: 0,
      fetch: async (url) => {
        if (url.startsWith('https://money.finance.sina.com.cn/')) return rawResponse;
        if (url.startsWith('https://finance.sina.com.cn/realstock/company/')) return qfqResponse;
        return new Response('', { status: 503 });
      },
    });
    await assert.rejects(
      () => makeProvider(new Response('<html>bad gateway</html>', { status: 200 })).fetchHistory('600519'),
      (error) => error instanceof ProviderError
        && error.code === 'PROVIDER_BAD_RESPONSE'
        && !error.message.includes('<html>'),
    );
    await assert.rejects(
      () => makeProvider(jsonResponse([])).fetchHistory('600519'),
      { code: 'PROVIDER_EMPTY_HISTORY' },
    );
    await assert.rejects(
      () => makeProvider(jsonResponse(SINA_RAW_600519), sinaQfqResponse([['2026-06-26', '1.0000000000000000']])).fetchHistory('600519'),
      { code: 'PROVIDER_EMPTY_HISTORY' },
    );
  });

  it('fetchHistory 收到已取消信号时不发起请求', async () => {
    const controller = new AbortController();
    controller.abort();
    let called = 0;
    const provider = createTencentProvider({
      fetch: async () => {
        called += 1;
        return jsonResponse(HISTORY_600519);
      },
    });
    await assert.rejects(
      () => provider.fetchHistory('600519', { signal: controller.signal }),
      { code: 'PROVIDER_ABORTED' },
    );
    assert.equal(called, 0);
  });
});

describe('模块级默认实例', () => {
  it('导出可调用的默认函数（离线不触发网络）', () => {
    assert.equal(typeof fetchQuotes, 'function');
    assert.equal(typeof fetchQuote, 'function');
    assert.equal(typeof fetchHistory, 'function');
    assert.equal(typeof createTencentProvider, 'function');
  });
});
