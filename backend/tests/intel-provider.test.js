
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  INTEL_SOURCES,
  CORE_ORG_IDS,
  IntelProviderError,
  NEWS_ENDPOINT,
  CNINFO_ENDPOINT,
  CNINFO_STOCK_LIST,
  EM_ANN_ENDPOINT,
  EM_REPORT_ENDPOINT,
  SINA_FLASH_ENDPOINT,
  EM_FLASH_ENDPOINT,
  GUBA_ENDPOINT,
  parseNewsJsonp,
  parseCninfoPayload,
  parseEastmoneyAnnouncements,
  parseEastmoneyReports,
  parseSinaFlash,
  parseEastmoneyFlash,
  parseEastmoneyGuba,
  formatAuthor,
  trimDecimal,
  createIntelProvider,
} from '../providers/intel.js';

const NOW_MS = Date.parse('2026-12-10T12:00:00+08:00');

const NEWS_ITEMS = [
  {
    code: '202612103952129156',
    title: '<em>白酒</em>概念表现强势',
    content: '酒鬼酒、青海春天涨停，&nbsp;板块成交额放大',
    date: '2026-12-10 10:24:22',
    mediaName: '第一财经',
    url: 'https://finance.eastmoney.com/a/202612103952129156.html',
  },
  {
    code: '202612103952129157',
    title: '机构调研<em>白酒</em>板块',
    content: '关注贵州茅台等龙头',
    date: '2026-12-10 09:10:00',
    mediaName: '证券时报',
    url: 'https://finance.eastmoney.com/a/202612103952129157.html',
  },
];

const NEWS_JSONP = 'cb(' + JSON.stringify({ code: 0, result: { cmsArticleWebOld: NEWS_ITEMS, hitsTotal: 8464 } }) + ');';

const CNINFO_ANN = {
  announcementId: '1225692814',
  secCode: '600519',
  secName: '贵州茅台',
  orgId: 'gssh0600519',
  announcementTitle: '贵州茅台第五届董事会2026年度第八次会议决议公告',
  announcementTime: 1795795200000,
  adjunctUrl: 'finalpage/2026-11-28/1225692814.PDF',
  adjunctType: 'PDF',
};

const CNINFO_SYM = { totalAnnouncement: 1, announcements: [CNINFO_ANN] };

const CNINFO_KW_ANN = {
  ...CNINFO_ANN,
  announcementId: '1216146371',
  secCode: '688156',
  secName: '路德环境',
  orgId: 'gssh0688156',
  announcementTitle: '关于<em>白酒</em>业务的自愿性公告',
  announcementTime: 1679097600000,
  adjunctUrl: 'finalpage/2023-03-18/1216146371.PDF',
};

const CNINFO_KW = { totalAnnouncement: 13, announcements: [CNINFO_KW_ANN] };

const EM_ANN_ITEM = {
  art_code: 'AN202611271832113732',
  codes: [{ stock_code: '600519', short_name: '贵州茅台' }],
  columns: [{ column_name: '分配预案' }, { column_name: '董事会决议公告' }],
  display_time: '2026-11-27 17:35:56:428',
  notice_date: '2026-11-28 00:00:00',
  title: '贵州茅台:贵州茅台第五届董事会2026年度第八次会议决议公告',
};

const EM_ANN_PAYLOAD = { success: 1, data: { list: [EM_ANN_ITEM] } };

const REPORT_ITEM = {
  title: '利润略超预期，盈利筑底企稳',
  stockCode: '600519',
  stockName: '贵州茅台',
  orgSName: '中邮证券',
  publishDate: '2026-11-19 00:00:00.000',
  infoCode: 'AP202611191831864270',
  predictThisYearEps: '66.8700000000',
  predictThisYearPe: '21.5700000000',
  emRatingName: '买入',
  indvInduName: '白酒Ⅱ',
  author: ['11000214820.蔡雪昱', '11000439031.张子健'],
  researcher: '蔡雪昱,张子健',
};

const REPORT_PAYLOAD = { hits: 60, data: [REPORT_ITEM] };

const SZSE_PAYLOAD = {
  stockList: [{ code: '000002', orgId: 'gssz0000002', zwjc: '万科A' }],
};

const SINA_FLASH_PAYLOAD = {
  result: {
    status: { code: 0 },
    data: {
      feed: {
        list: [
          {
            id: 5270760,
            rich_text: '【玛莎拉蒂纯电及增程车计划采用尊界新能源汽车品牌】12月10日晚间，江淮汽车与贵州茅台签署合作协议，白酒渠道与新能源汽车跨界合作。',
            create_time: '2026-12-10 21:23:59',
            commentid: 'live:finance-152-5270760:0',
            tag: [{ name: '公司' }, { name: '汽车' }],
            ext: JSON.stringify({
              stocks: [
                { market: 'cn', symbol: 'sh600418', key: '江淮汽车' },
                { market: 'cn', symbol: 'sh600519', key: '贵州茅台' },
              ],
              docurl: 'https://finance.sina.com.cn/7x24/2026-12-10/doc-inabc.shtml',
            }),
          },
          {
            id: 5270761,
            rich_text: '【美联储官员：通胀仍具粘性】美联储官员表示，当前通胀仍具粘性，降息节奏需要谨慎。',
            create_time: '2026-12-10 21:20:00',
            commentid: 'live:finance-152-5270761:0',
            tag: [{ name: '宏观' }],
            ext: JSON.stringify({ stocks: [] }),
          },
        ],
      },
    },
  },
};

const EM_FLASH_PAYLOAD = {
  req_trace: 'test',
  code: '1',
  message: 'success',
  data: {
    fastNewsList: [
      {
        summary: '布伦特原油期货涨幅扩大至1%，报90.622美元/桶。',
        code: '202612103952596120',
        showTime: '2026-12-10 21:18:00',
        title: '布伦特原油期货涨幅扩大至1%',
        stockList: ['90.BK1361'],
        pinglun_Num: 0,
      },
      {
        summary: '贵州茅台公告称，控股股东增持计划实施完毕，白酒板块关注度提升。',
        code: '202612103952599127',
        showTime: '2026-12-10 21:10:00',
        title: '贵州茅台：控股股东增持计划实施完毕',
        stockList: ['1.600519', '90.BK0477'],
        pinglun_Num: 3,
      },
    ],
  },
};

const GUBA_PAYLOAD = {
  count: 2,
  rc: 1,
  me: '操作成功',
  error_code: 0,
  re: [
    {
      htid: 12378,
      nickname: '白酒股集体拉升，诱多还是洗盘？',
      desc: '12月10日，白酒板块反弹，贵州茅台、五粮液同步走强。',
      postNumber: 5801,
      clickNumber: 1014717,
      stock_list: [
        { code: 'zssh0600519', qcode: '600519', name: '贵州茅台' },
        { code: 'zssz000858', qcode: '000858', name: '五粮液' },
      ],
      voteInfo: { title: '白酒股冲高回落，诱多还是洗盘？' },
    },
    {
      htid: 12281,
      nickname: '英伟达提交季报：黄仁勋年薪降至1美元',
      desc: '特朗普表示希望英伟达重新聘用黄仁勋。',
      postNumber: 3291,
      clickNumber: 441221,
      stock_list: [
        { qcode: 'BK1138', name: '液冷服务器' },
        { qcode: 'NVDA', name: '英伟达' },
      ],
      voteInfo: { title: '黄仁勋会不会二次离职英伟达？' },
    },
  ],
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

function textResponse(text, status = 200) {
  return new Response(text, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}

function successHandlers(overrides = {}) {
  return {
    news: () => textResponse(NEWS_JSONP),
    szse: () => jsonResponse(SZSE_PAYLOAD),
    cninfo: (href, init) => {
      const body = new URLSearchParams(init.body || '');
      return jsonResponse(body.get('searchkey') ? CNINFO_KW : CNINFO_SYM);
    },
    emAnn: () => jsonResponse(EM_ANN_PAYLOAD),
    report: () => jsonResponse(REPORT_PAYLOAD),
    sina: () => jsonResponse(SINA_FLASH_PAYLOAD),
    emFlash: () => jsonResponse(EM_FLASH_PAYLOAD),
    guba: () => jsonResponse(GUBA_PAYLOAD),
    ...overrides,
  };
}

function createFetchMock(overrides = {}) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const href = String(url);
    const record = {
      url: href,
      method: init.method || 'GET',
      body: typeof init.body === 'string' ? init.body : null,
    };
    calls.push(record);
    let handler = null;
    if (href.startsWith(NEWS_ENDPOINT)) handler = overrides.news;
    else if (href.startsWith(CNINFO_STOCK_LIST)) handler = overrides.szse;
    else if (href.startsWith(CNINFO_ENDPOINT)) handler = overrides.cninfo;
    else if (href.startsWith(EM_ANN_ENDPOINT)) handler = overrides.emAnn;
    else if (href.startsWith(EM_REPORT_ENDPOINT)) handler = overrides.report;
    else if (href.startsWith(SINA_FLASH_ENDPOINT)) handler = overrides.sina;
    else if (href.startsWith(EM_FLASH_ENDPOINT)) handler = overrides.emFlash;
    else if (href.startsWith(GUBA_ENDPOINT)) handler = overrides.guba;
    else throw new Error('unexpected request: ' + href);
    if (typeof handler !== 'function') throw new Error('no handler for: ' + href);
    return handler(href, init, record);
  };
  return { fetch, calls };
}

function callsFor(calls, prefix) {
  return calls.filter((call) => call.url.startsWith(prefix));
}

function statusOf(result, id) {
  return result.sourcesStatus.find((status) => status.id === id);
}

function createProvider(overrides = {}, options = {}) {
  const mock = createFetchMock(successHandlers(overrides));
  const provider = createIntelProvider({
    fetch: mock.fetch,
    timeoutMs: 2000,
    retries: 1,
    now: () => NOW_MS,
    ...options,
  });
  return { provider, calls: mock.calls };
}

test('INTEL_SOURCES 与 info 暴露七源契约元数据', () => {
  assert.equal(INTEL_SOURCES.length, 7);
  assert.deepEqual(INTEL_SOURCES.map((source) => source.id), [
    'eastmoney_news',
    'cninfo_ann',
    'eastmoney_ann',
    'eastmoney_report',
    'sina_flash',
    'eastmoney_flash',
    'eastmoney_guba',
  ]);
  assert.deepEqual(INTEL_SOURCES.map((source) => source.category), [
    'news',
    'announcement',
    'announcement',
    'report',
    'flash',
    'flash',
    'social',
  ]);
  assert.equal(INTEL_SOURCES[0].supportsKeyword, true);
  assert.equal(INTEL_SOURCES[0].supportsSymbol, true);
  assert.equal(INTEL_SOURCES[2].supportsKeyword, false);
  assert.equal(INTEL_SOURCES[4].supportsSymbol, true);
  assert.equal(INTEL_SOURCES[6].category, 'social');
  assert.equal(CORE_ORG_IDS['600519'], 'gssh0600519');
  const provider = createIntelProvider({ fetch: async () => textResponse(NEWS_JSONP) });
  assert.equal(provider.info(), INTEL_SOURCES);
});

test('parseNewsJsonp 保留 em 标签并解析真实 JSONP', () => {
  const items = parseNewsJsonp(NEWS_JSONP, { symbol: '600519', stockName: '贵州茅台', limit: 1 });
  assert.equal(items.length, 1);
  assert.equal(items[0].source, 'eastmoney_news');
  assert.equal(items[0].category, 'news');
  assert.equal(items[0].symbol, '600519');
  assert.equal(items[0].stockName, '贵州茅台');
  assert.equal(items[0].rawTitle, '<em>白酒</em>概念表现强势');
  assert.match(items[0].rawSummary, /酒鬼酒/);
  assert.equal(items[0].rawPublishedAt, '2026-12-10 10:24:22');
  assert.equal(items[0].url, 'https://finance.eastmoney.com/a/202612103952129156.html');
});

test('parseNewsJsonp 对坏 JSONP、错误码和缺列表抛出 INTEL_BAD_RESPONSE', () => {
  assert.throws(() => parseNewsJsonp('not-jsonp'), (error) => error.code === 'INTEL_BAD_RESPONSE');
  assert.throws(() => parseNewsJsonp('cb({broken})'), (error) => error.code === 'INTEL_BAD_RESPONSE');
  assert.throws(
    () => parseNewsJsonp('cb(' + JSON.stringify({ code: 1, result: {} }) + ')'),
    (error) => error.code === 'INTEL_BAD_RESPONSE',
  );
});

test('parseCninfoPayload 生成静态 PDF 地址并保留毫秒时间戳字符串', () => {
  const items = parseCninfoPayload(CNINFO_SYM, { limit: 5, requestedSymbol: '600519' });
  assert.equal(items.length, 1);
  assert.equal(items[0].externalId, '1225692814');
  assert.equal(items[0].source, 'cninfo_ann');
  assert.equal(items[0].category, 'announcement');
  assert.equal(items[0].symbol, '600519');
  assert.equal(items[0].stockName, '贵州茅台');
  assert.equal(items[0].rawPublishedAt, '1795795200000');
  assert.equal(items[0].url, 'https://static.cninfo.com.cn/finalpage/2026-11-28/1225692814.PDF');
  assert.equal(items[0].mediaName, '巨潮资讯');
});

test('parseEastmoneyAnnouncements 优先 notice_date 并保留 displayTime', () => {
  const items = parseEastmoneyAnnouncements(EM_ANN_PAYLOAD, { limit: 5, requestedSymbol: '600519' });
  assert.equal(items.length, 1);
  assert.equal(items[0].source, 'eastmoney_ann');
  assert.equal(items[0].symbol, '600519');
  assert.equal(items[0].stockName, '贵州茅台');
  assert.equal(items[0].rawPublishedAt, '2026-11-28 00:00:00');
  assert.equal(items[0].rawSummary, '分配预案、董事会决议公告');
  assert.equal(items[0].extra.displayTime, '2026-11-27 17:35:56:428');
  assert.equal(items[0].url, 'https://data.eastmoney.com/notices/detail/600519/AN202611271832113732.html');
});

test('parseEastmoneyReports 组合摘要、作者、评级和 PDF 地址', () => {
  const items = parseEastmoneyReports(REPORT_PAYLOAD, { limit: 5, requestedSymbol: '600519' });
  assert.equal(items.length, 1);
  assert.equal(items[0].source, 'eastmoney_report');
  assert.equal(items[0].category, 'report');
  assert.equal(items[0].symbol, '600519');
  assert.equal(items[0].stockName, '贵州茅台');
  assert.equal(items[0].rawPublishedAt, '2026-11-19 00:00:00.000');
  assert.equal(items[0].rawSummary, '中邮证券 · 评级 买入 · 预测EPS 66.87 · 预测PE 21.57 · 白酒Ⅱ');
  assert.equal(items[0].author, '蔡雪昱、张子健');
  assert.equal(items[0].rating, '买入');
  assert.equal(items[0].url, 'https://pdf.dfcfw.com/pdf/H3_AP202611191831864270_1.pdf');
  assert.equal(items[0].extra.predictThisYearEps, '66.87');
  assert.equal(items[0].extra.predictThisYearPe, '21.57');
});

test('parseSinaFlash 拆分【标题】正文并提取关联股票', () => {
  const items = parseSinaFlash(SINA_FLASH_PAYLOAD, { limit: 5 });
  assert.equal(items.length, 2);
  assert.equal(items[0].source, 'sina_flash');
  assert.equal(items[0].category, 'flash');
  assert.equal(items[0].rawTitle, '玛莎拉蒂纯电及增程车计划采用尊界新能源汽车品牌');
  assert.match(items[0].rawSummary, /江淮汽车/);
  assert.equal(items[0].rawPublishedAt, '2026-12-10 21:23:59');
  assert.equal(items[0].url, 'https://finance.sina.com.cn/7x24/2026-12-10/doc-inabc.shtml');
  assert.deepEqual(items[0].extra.stocks.map((entry) => entry.code), ['600418', '600519']);
  assert.deepEqual(items[0].extra.tags, ['公司', '汽车']);
  assert.equal(parseSinaFlash(SINA_FLASH_PAYLOAD, { limit: 1 }).length, 1);
});

test('parseEastmoneyFlash 解析快讯字段、股票列表和详情地址', () => {
  const items = parseEastmoneyFlash(EM_FLASH_PAYLOAD, { limit: 5 });
  assert.equal(items.length, 2);
  assert.equal(items[0].source, 'eastmoney_flash');
  assert.equal(items[0].category, 'flash');
  assert.equal(items[0].rawTitle, '布伦特原油期货涨幅扩大至1%');
  assert.match(items[0].rawSummary, /90\.622/);
  assert.equal(items[0].url, 'https://finance.eastmoney.com/a/202612103952596120.html');
  assert.deepEqual(items[1].extra.stockList.map((entry) => entry.code), ['600519']);
  assert.equal(items[1].extra.pinglunNum, 3);
});

test('parseEastmoneyGuba 解析热议话题、讨论量、投票和关联股票', () => {
  const items = parseEastmoneyGuba(GUBA_PAYLOAD, { limit: 5 });
  assert.equal(items.length, 2);
  assert.equal(items[0].source, 'eastmoney_guba');
  assert.equal(items[0].category, 'social');
  assert.equal(items[0].rawTitle, '白酒股集体拉升，诱多还是洗盘？');
  assert.match(items[0].rawSummary, /投票：白酒股冲高回落/);
  assert.equal(items[0].url, 'https://guba.eastmoney.com/topic,newtopic,12378.html');
  assert.equal(items[0].extra.postNumber, 5801);
  assert.equal(items[0].extra.clickNumber, 1014717);
  assert.deepEqual(items[0].extra.stockList.map((entry) => entry.code), ['600519', '000858']);
});

test('三个新源解析器对缺失列表抛出 INTEL_BAD_RESPONSE', () => {
  assert.throws(() => parseSinaFlash({}), (error) => error.code === 'INTEL_BAD_RESPONSE');
  assert.throws(() => parseEastmoneyFlash({ data: {} }), (error) => error.code === 'INTEL_BAD_RESPONSE');
  assert.throws(() => parseEastmoneyGuba({}), (error) => error.code === 'INTEL_BAD_RESPONSE');
});

test('formatAuthor 与 trimDecimal 处理真实字段变体', () => {
  assert.equal(formatAuthor(['11000214820.蔡雪昱', '11000439031.张子健'], null), '蔡雪昱、张子健');
  assert.equal(formatAuthor(null, '蔡雪昱,张子健'), '蔡雪昱、张子健');
  assert.equal(formatAuthor(null, '蔡雪昱、张子健'), '蔡雪昱、张子健');
  assert.equal(formatAuthor(['甲', '乙'], ''), '甲、乙');
  assert.equal(formatAuthor(null, null), null);
  assert.equal(trimDecimal('66.8700000000'), '66.87');
  assert.equal(trimDecimal('21.5700000000'), '21.57');
  assert.equal(trimDecimal('0.0000'), '0');
  assert.equal(trimDecimal('-1.5000'), '-1.5');
  assert.equal(trimDecimal(''), null);
  assert.equal(trimDecimal(null), null);
});

test('代码模式并行抓取七源并带正确 URL/body 参数', async () => {
  const { provider, calls } = createProvider();
  const result = await provider.fetchIntel({ symbol: '600519', limit: 3 });

  assert.equal(calls.length, 7);
  assert.equal(result.sourcesStatus.length, 7);
  assert.equal(result.rawItems.length, 8);
  for (const status of result.sourcesStatus) {
    assert.equal(status.ok, true, status.id + ': ' + status.error);
    assert.ok(status.durationMs >= 0);
    assert.equal(status.statusCode, 200);
  }
  assert.equal(statusOf(result, 'eastmoney_news').count, 2);
  assert.equal(statusOf(result, 'cninfo_ann').count, 1);
  assert.equal(statusOf(result, 'eastmoney_ann').count, 1);
  assert.equal(statusOf(result, 'eastmoney_report').count, 1);
  assert.equal(statusOf(result, 'sina_flash').count, 1);
  assert.equal(statusOf(result, 'eastmoney_flash').count, 1);
  assert.equal(statusOf(result, 'eastmoney_guba').count, 1);
  assert.equal(result.fetchedAt, '2026-12-10T04:00:00.000Z');

  const newsCall = callsFor(calls, NEWS_ENDPOINT)[0];
  const newsParam = JSON.parse(new URL(newsCall.url).searchParams.get('param'));
  assert.equal(newsParam.keyword, '600519');
  assert.equal(newsParam.param.cmsArticleWebOld.pageSize, 3);
  assert.equal(newsParam.param.cmsArticleWebOld.preTag, '<em>');

  const cninfoBody = new URLSearchParams(callsFor(calls, CNINFO_ENDPOINT)[0].body);
  assert.equal(cninfoBody.get('stock'), '600519,gssh0600519');
  assert.equal(cninfoBody.get('searchkey'), '');
  assert.equal(cninfoBody.get('column'), 'szse');
  assert.equal(cninfoBody.get('tabName'), 'fulltext');
  assert.equal(cninfoBody.get('pageSize'), '3');
  assert.equal(cninfoBody.get('isHLtitle'), 'true');

  const annCall = callsFor(calls, EM_ANN_ENDPOINT)[0];
  const annParam = new URL(annCall.url).searchParams;
  assert.equal(annParam.get('stock_list'), '600519');
  assert.equal(annParam.get('page_size'), '3');

  const reportCall = callsFor(calls, EM_REPORT_ENDPOINT)[0];
  const reportParam = new URL(reportCall.url).searchParams;
  assert.equal(reportParam.get('code'), '600519');
  assert.equal(reportParam.get('pageSize'), '3');
  assert.match(reportParam.get('beginTime'), /^\d{4}-\d{2}-\d{2}$/);
  assert.match(reportParam.get('endTime'), /^\d{4}-\d{2}-\d{2}$/);

  const sinaParam = new URL(callsFor(calls, SINA_FLASH_ENDPOINT)[0].url).searchParams;
  assert.equal(sinaParam.get('page_size'), '3');
  assert.equal(sinaParam.get('pagesize'), '3');
  assert.equal(sinaParam.get('zhibo_id'), '152');
  const flashParam = new URL(callsFor(calls, EM_FLASH_ENDPOINT)[0].url).searchParams;
  assert.equal(flashParam.get('pageSize'), '3');
  assert.equal(flashParam.get('fastColumn'), '102');
  const gubaParam = new URL(callsFor(calls, GUBA_ENDPOINT)[0].url).searchParams;
  assert.equal(gubaParam.get('param'), 'ps=3&p=1');
  assert.equal(gubaParam.get('path'), 'newtopic/api/Topic/HomePageListRead');

  const newsItem = result.rawItems.find((item) => item.source === 'eastmoney_news');
  assert.equal(newsItem.symbol, '600519');
  assert.equal(newsItem.stockName, '贵州茅台');
  const flashItem = result.rawItems.find((item) => item.source === 'eastmoney_flash');
  assert.equal(flashItem.symbol, '600519');
  assert.equal(result.rawItems.find((item) => item.source === 'sina_flash').symbol, '600519');
  assert.equal(result.rawItems.find((item) => item.source === 'eastmoney_guba').symbol, '600519');
});

test('关键词模式抓新闻、巨潮与三个新源，不请求东财公告/研报', async () => {
  const { provider, calls } = createProvider();
  const result = await provider.fetchIntel({ query: '白酒', limit: 4 });

  assert.equal(calls.length, 5);
  assert.deepEqual(result.sourcesStatus.map((status) => status.id), [
    'eastmoney_news',
    'cninfo_ann',
    'sina_flash',
    'eastmoney_flash',
    'eastmoney_guba',
  ]);
  assert.equal(result.rawItems.length, 6);

  const newsParam = JSON.parse(new URL(callsFor(calls, NEWS_ENDPOINT)[0].url).searchParams.get('param'));
  assert.equal(newsParam.keyword, '白酒');
  assert.equal(newsParam.param.cmsArticleWebOld.pageSize, 4);

  const cninfoBody = new URLSearchParams(callsFor(calls, CNINFO_ENDPOINT)[0].body);
  assert.equal(cninfoBody.get('stock'), '');
  assert.equal(cninfoBody.get('searchkey'), '白酒');
  assert.equal(cninfoBody.get('pageSize'), '4');

  const cninfoItem = result.rawItems.find((item) => item.source === 'cninfo_ann');
  assert.equal(cninfoItem.symbol, '688156');
  assert.equal(cninfoItem.sourceName, '巨潮资讯公告');
  assert.equal(statusOf(result, 'sina_flash').count, 1);
  assert.equal(statusOf(result, 'eastmoney_flash').count, 1);
  assert.equal(statusOf(result, 'eastmoney_guba').count, 1);
});

test('global、空 query 与全球信号走四源雷达并注入主题词', async () => {
  for (const input of [{}, { query: 'global' }, { query: '全球信号' }]) {
    const { provider, calls } = createProvider();
    const result = await provider.fetchIntel(input);
    assert.equal(calls.length, 4, JSON.stringify(input));
    assert.deepEqual(result.sourcesStatus.map((status) => status.id), [
      'sina_flash',
      'eastmoney_flash',
      'eastmoney_guba',
      'eastmoney_news',
    ]);
    assert.equal(result.rawItems.length, 8);
    const newsParam = JSON.parse(new URL(callsFor(calls, NEWS_ENDPOINT)[0].url).searchParams.get('param'));
    assert.equal(newsParam.keyword, '特朗普 美联储 关税 芯片');
    for (const status of result.sourcesStatus) {
      assert.equal(status.ok, true, status.id + ': ' + status.error);
      assert.equal(status.count, 2);
    }
  }
});

test('limit 被限制在 1..50，六位 query 自动按代码模式处理', async () => {
  const { provider, calls } = createProvider();
  const result = await provider.fetchIntel({ query: '600519', limit: 999 });

  assert.equal(result.sourcesStatus.length, 7);
  const newsParam = JSON.parse(new URL(callsFor(calls, NEWS_ENDPOINT)[0].url).searchParams.get('param'));
  assert.equal(newsParam.param.cmsArticleWebOld.pageSize, 50);
  assert.equal(new URLSearchParams(callsFor(calls, CNINFO_ENDPOINT)[0].body).get('pageSize'), '50');
  assert.equal(new URL(callsFor(calls, EM_ANN_ENDPOINT)[0].url).searchParams.get('page_size'), '50');
  assert.equal(new URL(callsFor(calls, EM_REPORT_ENDPOINT)[0].url).searchParams.get('pageSize'), '50');
  const sinaParam = new URL(callsFor(calls, SINA_FLASH_ENDPOINT)[0].url).searchParams;
  assert.equal(sinaParam.get('page_size'), '50');
  assert.equal(sinaParam.get('pagesize'), '50');
  assert.equal(new URL(callsFor(calls, EM_FLASH_ENDPOINT)[0].url).searchParams.get('pageSize'), '50');
  assert.equal(new URL(callsFor(calls, GUBA_ENDPOINT)[0].url).searchParams.get('param'), 'ps=50&p=1');
});

test('巨型单源异常被隔离，其他六源仍返回数据并重试一次', async () => {
  let newsAttempts = 0;
  const { provider, calls } = createProvider({
    news: () => {
      newsAttempts += 1;
      throw new Error('news down');
    },
  });
  const result = await provider.fetchIntel({ symbol: '600519' });

  assert.equal(newsAttempts, 2);
  assert.equal(callsFor(calls, NEWS_ENDPOINT).length, 2);
  const newsStatus = statusOf(result, 'eastmoney_news');
  assert.equal(newsStatus.ok, false);
  assert.equal(newsStatus.code, 'INTEL_NETWORK_ERROR');
  assert.match(newsStatus.error, /news down/);
  for (const id of [
    'cninfo_ann',
    'eastmoney_ann',
    'eastmoney_report',
    'sina_flash',
    'eastmoney_flash',
    'eastmoney_guba',
  ]) {
    assert.equal(statusOf(result, id).ok, true, id);
  }
  assert.equal(result.rawItems.length, 6);
});

test('5xx 自动重试一次后成功，404 不重试', async () => {
  let reportAttempts = 0;
  const first = createProvider({
    report: () => {
      reportAttempts += 1;
      return reportAttempts === 1 ? jsonResponse({ error: 'boom' }, 500) : jsonResponse(REPORT_PAYLOAD);
    },
  });
  const retried = await first.provider.fetchIntel({ symbol: '600519' });
  assert.equal(reportAttempts, 2);
  assert.equal(callsFor(first.calls, EM_REPORT_ENDPOINT).length, 2);
  assert.equal(statusOf(retried, 'eastmoney_report').ok, true);
  assert.equal(statusOf(retried, 'eastmoney_report').statusCode, 200);

  let notFoundAttempts = 0;
  const second = createProvider({
    report: () => {
      notFoundAttempts += 1;
      return jsonResponse({ error: 'missing' }, 404);
    },
  });
  const failed = await second.provider.fetchIntel({ symbol: '600519' });
  assert.equal(notFoundAttempts, 1);
  assert.equal(callsFor(second.calls, EM_REPORT_ENDPOINT).length, 1);
  const status = statusOf(failed, 'eastmoney_report');
  assert.equal(status.ok, false);
  assert.equal(status.statusCode, 404);
  assert.equal(status.code, 'INTEL_HTTP_ERROR');
});

test('403/567 不重试并熔断五分钟，冷却期内不发请求', async () => {
  for (const statusCode of [403, 567]) {
    const blocked = createProvider({
      emAnn: () => jsonResponse({ error: 'blocked' }, statusCode),
    });
    const first = await blocked.provider.fetchIntel({ symbol: '600519' });
    const firstStatus = statusOf(first, 'eastmoney_ann');
    assert.equal(firstStatus.ok, false);
    assert.equal(firstStatus.statusCode, statusCode);
    assert.equal(firstStatus.code, 'INTEL_HTTP_ERROR');
    assert.equal(callsFor(blocked.calls, EM_ANN_ENDPOINT).length, 1);

    const second = await blocked.provider.fetchIntel({ symbol: '600519' });
    const cooled = statusOf(second, 'eastmoney_ann');
    assert.equal(cooled.ok, false);
    assert.equal(cooled.code, 'INTEL_COOLDOWN');
    assert.match(cooled.error, /熔断/);
    assert.equal(cooled.count, 0);
    assert.equal(callsFor(blocked.calls, EM_ANN_ENDPOINT).length, 1);
    assert.equal(statusOf(second, 'eastmoney_news').ok, true);
  }
});

test('超时按 12s 默认值的可注入版本重试一次并报 INTEL_TIMEOUT', async () => {
  const hanging = (url, init = {}) =>
    new Promise((resolve, reject) => {
      const signal = init.signal;
      if (!signal) {
        reject(new Error('missing signal'));
        return;
      }
      signal.addEventListener(
        'abort',
        () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        },
        { once: true },
      );
    });
  const { provider, calls } = createProvider({ emAnn: hanging }, { timeoutMs: 10 });
  const result = await provider.fetchIntel({ symbol: '600519', limit: 1 });
  const status = statusOf(result, 'eastmoney_ann');
  assert.equal(status.ok, false);
  assert.equal(status.code, 'INTEL_TIMEOUT');
  assert.match(status.error, /超时/);
  assert.equal(callsFor(calls, EM_ANN_ENDPOINT).length, 2);
});

test('外部 signal 已取消时不发任何请求且不熔断', async () => {
  const { provider, calls } = createProvider();
  const controller = new AbortController();
  controller.abort();
  const result = await provider.fetchIntel({ symbol: '600519', signal: controller.signal });
  assert.equal(calls.length, 0);
  assert.deepEqual(result.sourcesStatus.map((status) => status.code), [
    'INTEL_ABORTED',
    'INTEL_ABORTED',
    'INTEL_ABORTED',
    'INTEL_ABORTED',
    'INTEL_ABORTED',
    'INTEL_ABORTED',
    'INTEL_ABORTED',
  ]);
});

test('非核心代码懒加载巨潮代码表并缓存 24 小时', async () => {
  const custom = {
    ...CNINFO_ANN,
    announcementId: '900001',
    secCode: '000002',
    secName: '万科A',
    orgId: 'gssz0000002',
    announcementTitle: '万科A关于召开股东大会的通知',
  };
  const { provider, calls } = createProvider({
    cninfo: () => jsonResponse({ totalAnnouncement: 1, announcements: [custom] }),
  });

  const first = await provider.fetchIntel({ symbol: '000002', limit: 1 });
  assert.equal(callsFor(calls, CNINFO_STOCK_LIST).length, 1);
  const firstBody = new URLSearchParams(callsFor(calls, CNINFO_ENDPOINT)[0].body);
  assert.equal(firstBody.get('stock'), '000002,gssz0000002');
  assert.equal(statusOf(first, 'cninfo_ann').ok, true);

  const second = await provider.fetchIntel({ symbol: '000002', limit: 1 });
  assert.equal(callsFor(calls, CNINFO_STOCK_LIST).length, 1);
  assert.equal(callsFor(calls, CNINFO_ENDPOINT).length, 2);
  assert.equal(new URLSearchParams(callsFor(calls, CNINFO_ENDPOINT)[1].body).get('stock'), '000002,gssz0000002');
  assert.equal(statusOf(second, 'cninfo_ann').ok, true);
});

test('巨潮代码表找不到 orgId 时仅该源失败并返回 INTEL_ORG_UNKNOWN', async () => {
  const { provider, calls } = createProvider({
    szse: () => jsonResponse({ stockList: [] }),
  });
  const result = await provider.fetchIntel({ symbol: '000003' });
  assert.equal(callsFor(calls, CNINFO_STOCK_LIST).length, 1);
  assert.equal(callsFor(calls, CNINFO_ENDPOINT).length, 0);
  const status = statusOf(result, 'cninfo_ann');
  assert.equal(status.ok, false);
  assert.equal(status.code, 'INTEL_ORG_UNKNOWN');
  assert.equal(statusOf(result, 'eastmoney_news').ok, true);
  assert.equal(statusOf(result, 'eastmoney_ann').ok, true);
  assert.equal(statusOf(result, 'eastmoney_report').ok, true);
});

test('缺少 fetch 报 INTEL_FETCH_MISSING，空 query 不再报错而进入全球雷达', async () => {
  assert.throws(
    () => createIntelProvider({ fetch: null }),
    (error) => error instanceof IntelProviderError && error.code === 'INTEL_FETCH_MISSING',
  );
  const { provider, calls } = createProvider();
  const result = await provider.fetchIntel({ query: '   ' });
  assert.equal(calls.length, 4);
  assert.deepEqual(result.sourcesStatus.map((status) => status.id), [
    'sina_flash',
    'eastmoney_flash',
    'eastmoney_guba',
    'eastmoney_news',
  ]);
});
