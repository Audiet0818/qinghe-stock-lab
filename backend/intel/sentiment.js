
/**
 * 青禾行情 · 场外信号金融情感与传导分析。
 *
 * 纯本地规则引擎：词典匹配 + 否定窗口 + 程度修饰 + 多空分歧 + 实体/因素/传导映射。
 * 不依赖任何第三方库，也不发起网络请求。
 */

export const FACTOR_CATALOG = Object.freeze([
  Object.freeze({
    id: 'geopolitics',
    name: '政要与地缘',
    description: '美国政要表态、关税与制裁、出口管制、实体清单、地缘冲突与外交事件。',
  }),
  Object.freeze({
    id: 'macro_policy',
    name: '宏观与央行',
    description: '美联储与央行政策、CPI/非农、降息加息、降准、LPR、财政与国债收益率。',
  }),
  Object.freeze({
    id: 'industry_event',
    name: '产业链事件',
    description: '科技巨头与产业链订单、砍单/加单、产能、价格战、新品与 AI 算力事件。',
  }),
  Object.freeze({
    id: 'commodity_fx',
    name: '大宗与外盘',
    description: '原油、黄金、碳酸锂、铜等大宗商品，以及汇率、美元指数与外盘指数联动。',
  }),
  Object.freeze({
    id: 'social_sentiment',
    name: '股吧与舆情',
    description: '东方财富股吧热议、发帖量与点击量、多空投票、散户情绪与短线分歧。',
  }),
  Object.freeze({
    id: 'governance_reg',
    name: '治理与监管',
    description: '公司治理、董事会分歧、监管问询与处罚、高管变动、回购增持减持与业绩修正。',
  }),
]);

const FACTOR_BY_ID = new Map(FACTOR_CATALOG.map((factor) => [factor.id, factor]));
const FACTOR_ORDER = new Map(FACTOR_CATALOG.map((factor, index) => [factor.id, index]));

const BULLISH_TERMS = [
  ['降息', 18, 'macro_policy'],
  ['降准', 18, 'macro_policy'],
  ['宽松', 14, 'macro_policy'],
  ['流动性改善', 12, 'macro_policy'],
  ['财政刺激', 15, 'macro_policy'],
  ['稳增长', 10, 'macro_policy'],
  ['减税', 12, 'macro_policy'],
  ['降费', 10, 'macro_policy'],
  ['逆回购', 10, 'macro_policy'],
  ['MLF净投放', 12, 'macro_policy'],
  ['豁免', 14, 'geopolitics'],
  ['签署协议', 12, 'geopolitics'],
  ['达成协议', 14, 'geopolitics'],
  ['和解', 12, 'geopolitics'],
  ['停火', 15, 'geopolitics'],
  ['缓和', 10, 'geopolitics'],
  ['外交突破', 12, 'geopolitics'],
  ['超预期', 16, 'industry_event'],
  ['订单增长', 16, 'industry_event'],
  ['加单', 14, 'industry_event'],
  ['扩产', 10, 'industry_event'],
  ['中标', 12, 'industry_event'],
  ['获批', 14, 'industry_event'],
  ['量产', 12, 'industry_event'],
  ['提价', 12, 'industry_event'],
  ['价格战缓和', 10, 'industry_event'],
  ['业绩预增', 16, 'industry_event'],
  ['扭亏', 12, 'industry_event'],
  ['突破', 12, 'industry_event'],
  ['新品', 10, 'industry_event'],
  ['放量上涨', 14, 'social_sentiment'],
  ['大涨', 16, 'social_sentiment'],
  ['猛涨', 14, 'social_sentiment'],
  ['涨停', 12, 'social_sentiment'],
  ['创新高', 12, 'social_sentiment'],
  ['历史新高', 12, 'social_sentiment'],
  ['飙升', 12, 'social_sentiment'],
  ['涨幅扩大', 10, 'commodity_fx'],
  ['增持', 14, 'governance_reg'],
  ['回购', 14, 'governance_reg'],
  ['分红', 10, 'governance_reg'],
  ['股权激励', 12, 'governance_reg'],
  ['净流入', 12, 'social_sentiment'],
  ['看多', 10, 'social_sentiment'],
  ['人气回升', 8, 'social_sentiment'],
  ['利好', 12, 'industry_event'],
  ['上涨', 8, 'social_sentiment'],
  ['增长', 8, 'industry_event'],
  ['盈利', 8, 'industry_event'],
  ['复苏', 10, 'macro_policy'],
];

const BEARISH_TERMS = [
  ['加征关税', 30, 'geopolitics'],
  ['关税', 20, 'geopolitics'],
  ['制裁', 20, 'geopolitics'],
  ['出口管制', 24, 'geopolitics'],
  ['实体清单', 22, 'geopolitics'],
  ['贸易战', 18, 'geopolitics'],
  ['施压', 14, 'geopolitics'],
  ['屈服', 16, 'geopolitics'],
  ['冲突升级', 20, 'geopolitics'],
  ['地缘冲突', 16, 'geopolitics'],
  ['断供', 18, 'geopolitics'],
  ['封锁', 16, 'geopolitics'],
  ['脱钩', 14, 'geopolitics'],
  ['空袭', 18, 'geopolitics'],
  ['加息', 18, 'macro_policy'],
  ['缩表', 16, 'macro_policy'],
  ['通胀升温', 14, 'macro_policy'],
  ['流动性收紧', 14, 'macro_policy'],
  ['国债收益率上升', 12, 'macro_policy'],
  ['砍单', 18, 'industry_event'],
  ['订单下滑', 14, 'industry_event'],
  ['价格战', 12, 'industry_event'],
  ['产能过剩', 12, 'industry_event'],
  ['不及预期', 16, 'industry_event'],
  ['低于预期', 14, 'industry_event'],
  ['亏损', 15, 'industry_event'],
  ['下调评级', 16, 'industry_event'],
  ['下调', 12, 'industry_event'],
  ['裁员', 14, 'industry_event'],
  ['停产', 14, 'industry_event'],
  ['召回', 12, 'industry_event'],
  ['事故', 12, 'industry_event'],
  ['起诉', 18, 'governance_reg'],
  ['立案调查', 22, 'governance_reg'],
  ['调查', 12, 'governance_reg'],
  ['问询函', 16, 'governance_reg'],
  ['监管警示', 14, 'governance_reg'],
  ['处罚', 14, 'governance_reg'],
  ['减持', 16, 'governance_reg'],
  ['暴雷', 20, 'governance_reg'],
  ['违约', 20, 'governance_reg'],
  ['退市', 25, 'governance_reg'],
  ['质押', 10, 'governance_reg'],
  ['商誉减值', 18, 'governance_reg'],
  ['冻结', 16, 'governance_reg'],
  ['董事会分歧', 16, 'governance_reg'],
  ['高管变动', 10, 'governance_reg'],
  ['净流出', 12, 'social_sentiment'],
  ['回落', 10, 'social_sentiment'],
  ['大跌', 18, 'social_sentiment'],
  ['暴跌', 18, 'social_sentiment'],
  ['重挫', 16, 'social_sentiment'],
  ['跌停', 14, 'social_sentiment'],
  ['看空', 10, 'social_sentiment'],
  ['恐慌', 12, 'social_sentiment'],
  ['抛售', 12, 'social_sentiment'],
  ['诱多', 10, 'social_sentiment'],
  ['洗盘', 8, 'social_sentiment'],
  ['跌幅扩大', 10, 'commodity_fx'],
  ['利空', 12, 'industry_event'],
  ['承压', 10, 'industry_event'],
  ['风险', 10, 'industry_event'],
  ['下跌', 8, 'social_sentiment'],
];

const PATTERN_TERMS = [
  {
    pattern: /暂无[^。；！？]{0,20}(?:计划|规划|布局)/g,
    term: '暂无…计划',
    weight: -20,
    factor: 'industry_event',
  },
];

const NEGATORS = ['暂无', '不涉及', '否认', '取消', '豁免', '解除', '避免', '停止', '并没有', '没有', '不再', '拒绝', '无', '未'];
const MIXED_PHRASES = ['诱多还是洗盘', '多空分歧', '冲高回落', '面临两难', '多空博弈', '分歧加大'];
const INTENSIFIERS = [
  { term: '300%', multiplier: 1.5 },
  { term: '超亿元', multiplier: 1.4 },
  { term: '大幅', multiplier: 1.25 },
  { term: '飙升', multiplier: 1.25 },
  { term: '重挫', multiplier: 1.25 },
  { term: '猛涨', multiplier: 1.25 },
  { term: '暴跌', multiplier: 1.25 },
  { term: '突发', multiplier: 1.25 },
  { term: '紧急', multiplier: 1.25 },
  { term: '历史新高', multiplier: 1.25 },
];

const FACTOR_KEYWORDS = {
  geopolitics: ['特朗普', 'Trump', '白宫', '关税', '制裁', '出口管制', '实体清单', '贸易战', '地缘', '冲突', '外交', '拜登', '普京', '中东', '俄乌'],
  macro_policy: ['美联储', '鲍威尔', 'Powell', 'CPI', '非农', '降息', '加息', '央行', '降准', 'LPR', '财政', '国债收益率', '通胀', '流动性', '逆回购', 'MLF'],
  industry_event: ['黄仁勋', '英伟达', 'NVIDIA', '马斯克', '特斯拉', '苹果', '华为', '台积电', '芯片', '半导体', 'AI算力', '算力', '砍单', '加单', '价格战', '产能', '新品', '人形机器人', '机器人', '新能源车', '光伏', '锂电'],
  commodity_fx: ['原油', '布伦特', '黄金', '碳酸锂', '铜', '汇率', '离岸人民币', '美元指数', '纳斯达克', 'A50', '恒生科技', '期货', '大宗商品', '白银'],
  social_sentiment: ['股吧', '热议', '发帖', '讨论', '点击', '浏览量', '多空', '投票', '散户', '情绪', '洗盘', '诱多', '分歧', '涨停', '跌停', '人气', '冲高回落'],
  governance_reg: ['起诉', '董事会', '证监会', '问询函', '监管', '警示', '高管', '变动', '回购', '增持', '减持', '业绩修正', '立案', '处罚', '合规', '股东大会', '分红', '股权激励', '商誉减值'],
};

const ENTITY_ALIASES = [
  ['特朗普', ['特朗普', 'Trump']],
  ['黄仁勋', ['黄仁勋']],
  ['马斯克', ['马斯克', 'Musk']],
  ['鲍威尔', ['鲍威尔', 'Powell']],
  ['英伟达', ['英伟达', 'NVIDIA', 'NVDA']],
  ['美联储', ['美联储', 'Federal Reserve', 'Fed']],
  ['特斯拉', ['特斯拉', 'Tesla']],
  ['华为', ['华为']],
  ['宁德时代', ['宁德时代']],
  ['贵州茅台', ['贵州茅台', '茅台']],
  ['央行', ['中国人民银行', '央行']],
  ['台积电', ['台积电', 'TSMC']],
  ['苹果', ['苹果', 'Apple']],
  ['白宫', ['白宫']],
  ['证监会', ['证监会']],
  ['商务部', ['商务部']],
  ['国务院', ['国务院']],
  ['财政部', ['财政部']],
  ['工信部', ['工信部']],
];

const TRANSMISSION = {
  geopolitics: {
    trigger: '政要关税/出口限制表态',
    sectors: ['半导体', 'AI算力', '国产替代', '军工'],
    symbols: ['300750'],
    impact: '海外限制与关税扰动出口链，同时催化国产替代与自主可控关注',
  },
  macro_policy: {
    trigger: '央行/宏观流动性变化',
    sectors: ['银行', '保险', '券商', '房地产'],
    symbols: ['000001', '600036', '601318'],
    impact: '流动性预期变化影响金融股估值与市场风险偏好',
  },
  industry_event: {
    trigger: '产业链/科技巨头事件',
    sectors: ['半导体', 'AI算力', '消费电子', '新能源汽车'],
    symbols: ['300750', '002594'],
    impact: '产业链订单与科技巨头动向影响相关成长板块',
  },
  commodity_fx: {
    trigger: '大宗商品/外盘联动',
    sectors: ['有色金属', '石油石化', '黄金', '出口链'],
    symbols: ['300750', '600900'],
    impact: '大宗商品与汇率波动影响资源品、出口链与通胀预期',
  },
  social_sentiment: {
    trigger: '股吧舆情/资金情绪',
    sectors: ['券商', '互联网金融', '题材股'],
    symbols: ['000001'],
    impact: '股吧热度与多空分歧放大短线波动，情绪交易需结合基本面',
  },
  governance_reg: {
    trigger: '公司治理/监管事件',
    sectors: ['上市公司治理', '券商', '白酒'],
    symbols: [],
    impact: '治理与监管事件影响风险溢价与机构持仓偏好',
  },
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function asText(value) {
  return typeof value === 'string' ? value : '';
}

function normalize(value) {
  return asText(value).toLowerCase();
}

function detectIntensity(text) {
  let multiplier = 1;
  for (const entry of INTENSIFIERS) {
    if (text.includes(entry.term)) multiplier = Math.max(multiplier, entry.multiplier);
  }
  return multiplier;
}

function findNegated(text, index) {
  const rawPrefix = text.slice(Math.max(0, index - 6), index);
  const clauseParts = rawPrefix.split(/[，。；！？：,.;!?]/);
  const tail = clauseParts[clauseParts.length - 1] ?? rawPrefix;
  const prefix = tail.split(String.fromCharCode(10)).pop() ?? tail;
  return NEGATORS.some((negator) => prefix.includes(negator));
}

function overlaps(occupied, start, end) {
  return occupied.some(([left, right]) => start < right && end > left);
}

function collectFieldMatches(text, fieldWeight) {
  const lower = text.toLowerCase();
  const candidates = [];

  for (const [term, weight, factor] of BULLISH_TERMS) {
    const needle = term.toLowerCase();
    let from = 0;
    while (from <= lower.length) {
      const index = lower.indexOf(needle, from);
      if (index < 0) break;
      candidates.push({ term, baseWeight: Math.abs(weight), factor, index, length: needle.length });
      from = index + Math.max(1, needle.length);
    }
  }
  for (const [term, weight, factor] of BEARISH_TERMS) {
    const needle = term.toLowerCase();
    let from = 0;
    while (from <= lower.length) {
      const index = lower.indexOf(needle, from);
      if (index < 0) break;
      candidates.push({ term, baseWeight: -Math.abs(weight), factor, index, length: needle.length });
      from = index + Math.max(1, needle.length);
    }
  }

  for (const entry of PATTERN_TERMS) {
    entry.pattern.lastIndex = 0;
    let match;
    while ((match = entry.pattern.exec(text)) !== null) {
      candidates.push({
        term: entry.term,
        baseWeight: entry.weight,
        factor: entry.factor,
        index: match.index,
        length: match[0].length,
      });
    }
  }

  candidates.sort((a, b) => b.length - a.length || a.index - b.index);
  const occupied = [];
  const selected = [];
  for (const candidate of candidates) {
    const end = candidate.index + candidate.length;
    if (overlaps(occupied, candidate.index, end)) continue;
    occupied.push([candidate.index, end]);
    const negated = findNegated(text, candidate.index);
    const bullish = candidate.baseWeight > 0;
    const polarity = negated ? (bullish ? 'bearish' : 'bullish') : (bullish ? 'bullish' : 'bearish');
    const direction = negated ? -1 : 1;
    const weight = Math.round(candidate.baseWeight * fieldWeight * detectIntensity(text) * direction);
    selected.push({
      term: candidate.term,
      polarity,
      weight,
      factor: candidate.factor,
      negated,
    });
  }
  return selected;
}

const TERM_ORDER = new Map(
  [...BULLISH_TERMS, ...BEARISH_TERMS].map(([term], index) => [term, index]),
);

function mergeSignals(signals) {
  const byTerm = new Map();
  for (const signal of signals) {
    const key = signal.term + '|' + signal.factor;
    const current = byTerm.get(key);
    if (!current || Math.abs(signal.weight) > Math.abs(current.weight)) {
      byTerm.set(key, signal);
    }
  }
  // 同权重按词条表声明顺序排列，避免操作系统区域设置改变 API 顺序。
  return [...byTerm.values()].sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight)
    || (TERM_ORDER.get(a.term) ?? Number.MAX_SAFE_INTEGER) - (TERM_ORDER.get(b.term) ?? Number.MAX_SAFE_INTEGER)
    || (a.term < b.term ? -1 : a.term > b.term ? 1 : 0));
}

function detectFactors(text, item, signals) {
  const lower = normalize(text);
  const found = new Set();
  for (const [factor, keywords] of Object.entries(FACTOR_KEYWORDS)) {
    if (keywords.some((keyword) => lower.includes(keyword.toLowerCase()))) found.add(factor);
  }
  if (item?.category === 'social' || item?.source === 'eastmoney_guba') found.add('social_sentiment');
  for (const signal of signals) {
    if (signal.factor) found.add(signal.factor);
  }
  return [...found]
    .filter((factor) => FACTOR_BY_ID.has(factor))
    .sort((a, b) => FACTOR_ORDER.get(a) - FACTOR_ORDER.get(b));
}

function detectEntities(text) {
  const lower = normalize(text);
  const found = [];
  for (const [name, aliases] of ENTITY_ALIASES) {
    let earliest = -1;
    for (const alias of aliases) {
      const index = lower.indexOf(alias.toLowerCase());
      if (index >= 0 && (earliest < 0 || index < earliest)) earliest = index;
    }
    if (earliest >= 0) found.push({ name, index: earliest });
  }
  return found.sort((a, b) => a.index - b.index || a.name.localeCompare(b.name)).map((entry) => entry.name).slice(0, 12);
}

function labelFromScore(score) {
  if (score >= 8) return 'bullish';
  if (score <= -8) return 'bearish';
  return 'neutral';
}

function buildTransmission(factors, signals, item) {
  const factorScores = new Map();
  for (const signal of signals) {
    factorScores.set(signal.factor, (factorScores.get(signal.factor) ?? 0) + signal.weight);
  }
  const transmissions = [];
  for (const factor of factors) {
    const mapping = TRANSMISSION[factor];
    if (!mapping) continue;
    const total = factorScores.get(factor) ?? 0;
    const direction = total > 0 ? 'bullish' : total < 0 ? 'bearish' : 'neutral';
    const symbols = factor === 'governance_reg' && item?.symbol
      ? [String(item.symbol)]
      : [...mapping.symbols];
    transmissions.push({
      trigger: mapping.trigger,
      sectors: [...mapping.sectors],
      symbols,
      direction,
      impact: mapping.impact,
    });
  }
  return transmissions;
}

export function analyzeSentiment(item = {}, options = {}) {
  const source = item && typeof item === 'object' ? item : {};
  const title = asText(source.title ?? source.rawTitle);
  const summary = asText(source.summary ?? source.rawSummary);
  const context = [title, summary, source.stockName, options.stockName].filter(Boolean).join('。');

  const signals = mergeSignals([
    ...collectFieldMatches(title, 1.4),
    ...collectFieldMatches(summary, 1.0),
  ]);

  const positive = signals.filter((signal) => signal.weight > 0).reduce((sum, signal) => sum + signal.weight, 0);
  const negative = signals.filter((signal) => signal.weight < 0).reduce((sum, signal) => sum + Math.abs(signal.weight), 0);
  const rawScore = positive - negative;
  const score = clamp(Math.round(rawScore), -100, 100);

  const explicitMixed = MIXED_PHRASES.some((phrase) => context.includes(phrase));
  const mixed = explicitMixed || (positive >= 18 && negative >= 18 && Math.abs(positive - negative) <= 12);
  const label = mixed ? 'mixed' : labelFromScore(score);

  const factors = detectFactors(context, source, signals);
  const entities = detectEntities(context);
  const transmission = buildTransmission(factors, signals, source);

  const magnitude = Math.abs(score);
  const confidence = signals.length === 0 && factors.length === 0 && entities.length === 0
    ? 0
    : clamp(Math.round(
      30
      + Math.min(45, magnitude * 0.8)
      + Math.min(15, signals.length * 3)
      + Math.min(8, entities.length * 1.5)
      + Math.min(10, factors.length * 2)
      + (mixed ? 5 : 0),
    ), 0, 100);

  const intensity = magnitude >= 55 || signals.length >= 3
    ? 'high'
    : magnitude >= 18 || signals.length >= 2
      ? 'medium'
      : 'low';

  return {
    score,
    label,
    confidence,
    intensity,
    factors,
    entities,
    signals: signals.slice(0, 12),
    transmission,
  };
}

function emptyCounts() {
  return { bullish: 0, bearish: 0, neutral: 0, mixed: 0 };
}

export function summarizeSentiment(items = []) {
  const list = Array.isArray(items) ? items : [];
  const counts = emptyCounts();
  const factorStats = new Map(FACTOR_CATALOG.map((factor) => [factor.id, { count: 0, total: 0 }]));
  let scoreTotal = 0;
  const scored = [];

  for (const item of list) {
    const sentiment = item?.sentiment && typeof item.sentiment.score === 'number'
      ? item.sentiment
      : analyzeSentiment(item);
    if (Object.prototype.hasOwnProperty.call(counts, sentiment.label)) counts[sentiment.label] += 1;
    else counts.neutral += 1;
    scoreTotal += Number.isFinite(sentiment.score) ? sentiment.score : 0;
    for (const factor of sentiment.factors ?? []) {
      const stats = factorStats.get(factor);
      if (stats) {
        stats.count += 1;
        stats.total += sentiment.score;
      }
    }
    scored.push({ item, sentiment });
  }

  const total = list.length;
  const overallScore = total === 0 ? 0 : clamp(Math.round(scoreTotal / total), -100, 100);
  const overallLabel = counts.mixed > 0 && counts.mixed >= Math.max(counts.bullish, counts.bearish)
    ? 'mixed'
    : labelFromScore(overallScore);
  const factorBreakdown = FACTOR_CATALOG.map((factor) => {
    const stats = factorStats.get(factor.id);
    return {
      id: factor.id,
      name: factor.name,
      count: stats.count,
      avgScore: stats.count === 0 ? 0 : Math.round(stats.total / stats.count),
    };
  });

  const topSignals = scored
    .slice()
    .sort((a, b) => Math.abs(b.sentiment.score) - Math.abs(a.sentiment.score))
    .slice(0, 10)
    .map(({ item, sentiment }) => ({
      id: item?.externalId ?? item?.id ?? null,
      title: item?.title ?? item?.rawTitle ?? '',
      sourceName: item?.sourceName ?? '',
      score: sentiment.score,
      label: sentiment.label,
      factors: [...sentiment.factors],
      entities: [...sentiment.entities],
      transmission: sentiment.transmission.map((entry) => ({ ...entry, sectors: [...entry.sectors], symbols: [...entry.symbols] })),
    }));

  return {
    overallScore,
    overallLabel,
    counts,
    bullishRatio: total === 0 ? 0 : Math.round((counts.bullish / total) * 10_000) / 10_000,
    bearishRatio: total === 0 ? 0 : Math.round((counts.bearish / total) * 10_000) / 10_000,
    factorBreakdown,
    topSignals,
  };
}

export default {
  FACTOR_CATALOG,
  analyzeSentiment,
  summarizeSentiment,
};
