
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FACTOR_CATALOG,
  analyzeSentiment,
  summarizeSentiment,
} from '../intel/sentiment.js';

function analyze(title, extra = {}) {
  return analyzeSentiment({ title, summary: '', category: 'news', ...extra });
}

test('FACTOR_CATALOG 固定六因素及顺序', () => {
  assert.equal(FACTOR_CATALOG.length, 6);
  assert.deepEqual(FACTOR_CATALOG.map((factor) => factor.id), [
    'geopolitics',
    'macro_policy',
    'industry_event',
    'commodity_fx',
    'social_sentiment',
    'governance_reg',
  ]);
  for (const factor of FACTOR_CATALOG) {
    assert.equal(typeof factor.name, 'string');
    assert.ok(factor.name.length > 0);
    assert.equal(typeof factor.description, 'string');
    assert.ok(factor.description.length > 0);
  }
  assert.equal(Object.isFrozen(FACTOR_CATALOG), true);
});

test('特朗普加征 300% 关税判为地缘利空并生成传导', () => {
  const result = analyze('特朗普宣布对华加征300%关税');
  assert.equal(result.score, -42);
  assert.equal(result.label, 'bearish');
  assert.equal(result.confidence, 70);
  assert.equal(result.intensity, 'medium');
  assert.deepEqual(result.factors, ['geopolitics']);
  assert.deepEqual(result.entities, ['特朗普']);
  assert.equal(result.signals.length, 1);
  assert.equal(result.signals[0].term, '关税');
  assert.equal(result.signals[0].polarity, 'bearish');
  assert.equal(result.signals[0].negated, false);
  assert.equal(result.signals[0].weight, -42);
  assert.equal(result.signals[0].factor, 'geopolitics');
  assert.equal(result.transmission.length, 1);
  assert.equal(result.transmission[0].direction, 'bearish');
  assert.deepEqual(result.transmission[0].symbols, ['300750']);
  assert.ok(result.transmission[0].sectors.includes('半导体'));
});

test('取消关税通过否定窗口翻转为利多', () => {
  const result = analyze('美方宣布取消部分对华关税');
  assert.equal(result.score, 28);
  assert.equal(result.label, 'bullish');
  assert.equal(result.signals[0].term, '关税');
  assert.equal(result.signals[0].polarity, 'bullish');
  assert.equal(result.signals[0].negated, true);
  assert.equal(result.factors.includes('geopolitics'), true);
});

test('豁免制裁翻转为利多并保留两个信号', () => {
  const result = analyze('美国宣布豁免部分对华制裁');
  assert.equal(result.score, 48);
  assert.equal(result.label, 'bullish');
  const sanction = result.signals.find((signal) => signal.term === '制裁');
  assert.equal(sanction.negated, true);
  assert.equal(sanction.polarity, 'bullish');
  const exemption = result.signals.find((signal) => signal.term === '豁免');
  assert.equal(exemption.negated, false);
  assert.equal(exemption.polarity, 'bullish');
});

test('暂无计划不被误判为机器人利多', () => {
  const result = analyze('公司暂无向人形机器人方向发展的计划');
  assert.equal(result.score, -28);
  assert.equal(result.label, 'bearish');
  assert.deepEqual(result.factors, ['industry_event']);
  assert.equal(result.signals[0].term, '暂无…计划');
  assert.equal(result.signals[0].polarity, 'bearish');
  assert.equal(result.signals[0].negated, false);
});

test('美联储降息识别宏观因素与实体', () => {
  const result = analyze('美联储宣布降息25个基点');
  assert.equal(result.score, 25);
  assert.equal(result.label, 'bullish');
  assert.deepEqual(result.factors, ['macro_policy']);
  assert.deepEqual(result.entities, ['美联储']);
  assert.equal(result.transmission[0].direction, 'bullish');
  assert.deepEqual(result.transmission[0].symbols, ['000001', '600036', '601318']);
});

test('英伟达业绩超预期识别产业链因素与关键人物', () => {
  const result = analyze('英伟达业绩超预期，黄仁勋称订单增长');
  assert.equal(result.score, 44);
  assert.equal(result.label, 'bullish');
  assert.deepEqual(result.factors, ['industry_event']);
  assert.deepEqual(result.entities, ['英伟达', '黄仁勋']);
  assert.deepEqual(result.signals.map((signal) => signal.term), ['超预期', '订单增长']);
  assert.equal(result.transmission[0].direction, 'bullish');
  assert.deepEqual(result.transmission[0].symbols, ['300750', '002594']);
});

test('冲高回落与诱多还是洗盘识别为 mixed', () => {
  const result = analyze('创指猛涨近4%后回落，诱多还是洗盘？');
  assert.equal(result.label, 'mixed');
  assert.equal(result.score, -24);
  assert.equal(result.intensity, 'high');
  assert.deepEqual(result.factors, ['social_sentiment']);
  assert.ok(result.signals.some((signal) => signal.term === '诱多' && signal.polarity === 'bearish'));
  assert.ok(result.transmission.some((entry) => entry.sectors.includes('券商')));
});

test('证监会问询函与暴跌叠加为治理监管利空', () => {
  const result = analyze('某公司遭证监会问询函，股价暴跌');
  assert.equal(result.score, -59);
  assert.equal(result.label, 'bearish');
  assert.equal(result.intensity, 'high');
  assert.ok(result.factors.includes('governance_reg'));
  assert.ok(result.factors.includes('social_sentiment'));
  assert.deepEqual(result.entities, ['证监会']);
  assert.equal(result.transmission.find((entry) => entry.trigger.includes('治理')).direction, 'bearish');
});

test('原油与黄金识别大宗因素并映射资源板块', () => {
  const result = analyze('布伦特原油大涨3%，黄金创新高');
  assert.ok(result.score > 0);
  assert.equal(result.label, 'bullish');
  assert.ok(result.factors.includes('commodity_fx'));
  const transmission = result.transmission.find((entry) => entry.trigger.includes('大宗商品'));
  assert.ok(transmission);
  assert.ok(transmission.sectors.includes('石油石化'));
  assert.ok(transmission.sectors.includes('黄金'));
  assert.ok(transmission.symbols.includes('600900'));
});

test('普通公告为中性且不编造置信度', () => {
  const result = analyze('公司发布日常经营公告');
  assert.deepEqual(result, {
    score: 0,
    label: 'neutral',
    confidence: 0,
    intensity: 'low',
    factors: [],
    entities: [],
    signals: [],
    transmission: [],
  });
});

test('情感输出始终在契约范围内', () => {
  const cases = [
    '特朗普称将对芯片加征关税，英伟达暴跌',
    '央行降准0.5个百分点，释放长期资金超万亿元',
    '公司回购股份并上调评级',
    '股东减持，业绩修正下调',
    '突发：中东冲突升级，原油飙升',
    '多空分歧加大，冲高回落',
  ];
  for (const title of cases) {
    const result = analyze(title);
    assert.ok(result.score >= -100 && result.score <= 100, title);
    assert.ok(result.confidence >= 0 && result.confidence <= 100, title);
    assert.ok(['bullish', 'bearish', 'neutral', 'mixed'].includes(result.label), title);
    assert.ok(['low', 'medium', 'high'].includes(result.intensity), title);
    assert.ok(Array.isArray(result.signals));
    assert.ok(Array.isArray(result.factors));
    assert.ok(Array.isArray(result.entities));
    assert.ok(Array.isArray(result.transmission));
  }
});

test('summarizeSentiment 统计多空、因素与高信号', () => {
  const items = [
    {
      externalId: 't1',
      title: '美联储宣布降息25个基点',
      sourceName: '测试源',
      category: 'news',
    },
    {
      externalId: 't2',
      title: '特朗普宣布对华加征300%关税',
      sourceName: '测试源',
      category: 'news',
    },
    {
      externalId: 't3',
      title: '公司发布日常经营公告',
      sourceName: '测试源',
      category: 'news',
    },
    {
      externalId: 't4',
      title: '创指猛涨近4%后回落，诱多还是洗盘？',
      sourceName: '测试源',
      category: 'social',
    },
  ];
  const summary = summarizeSentiment(items);
  assert.deepEqual(summary.counts, { bullish: 1, bearish: 1, neutral: 1, mixed: 1 });
  assert.equal(summary.overallScore, -10);
  assert.equal(summary.overallLabel, 'mixed');
  assert.equal(summary.bullishRatio, 0.25);
  assert.equal(summary.bearishRatio, 0.25);
  assert.equal(summary.factorBreakdown.length, 6);
  assert.deepEqual(summary.factorBreakdown.map((entry) => entry.id), FACTOR_CATALOG.map((entry) => entry.id));
  const geopolitics = summary.factorBreakdown.find((entry) => entry.id === 'geopolitics');
  assert.equal(geopolitics.count, 1);
  assert.equal(geopolitics.avgScore, -42);
  const macro = summary.factorBreakdown.find((entry) => entry.id === 'macro_policy');
  assert.equal(macro.count, 1);
  assert.equal(macro.avgScore, 25);
  assert.equal(summary.topSignals.length, 4);
  assert.equal(summary.topSignals[0].id, 't2');
  assert.equal(summary.topSignals[0].score, -42);
  assert.equal(summary.topSignals[0].label, 'bearish');
  assert.deepEqual(summary.topSignals[0].entities, ['特朗普']);
  assert.equal(Array.isArray(summary.topSignals[0].transmission), true);
  assert.equal(summary.topSignals[0].sourceName, '测试源');
});

test('summarizeSentiment 空数组返回稳定零值', () => {
  const summary = summarizeSentiment([]);
  assert.equal(summary.overallScore, 0);
  assert.equal(summary.overallLabel, 'neutral');
  assert.deepEqual(summary.counts, { bullish: 0, bearish: 0, neutral: 0, mixed: 0 });
  assert.equal(summary.bullishRatio, 0);
  assert.equal(summary.bearishRatio, 0);
  assert.equal(summary.factorBreakdown.length, 6);
  for (const factor of summary.factorBreakdown) {
    assert.equal(factor.count, 0);
    assert.equal(factor.avgScore, 0);
  }
  assert.deepEqual(summary.topSignals, []);
});

test('否定词不跨分句误伤后续利多词', () => {
  const result = analyzeSentiment({ title: '暂无减持计划，业绩大涨超预期', summary: '' });
  assert.equal(result.label, 'bullish');
  assert.ok(result.score > 0);
  const surge = result.signals.find((s) => s.term === '大涨');
  assert.ok(surge);
  assert.equal(surge.negated, false);
});
