import fs from 'node:fs';
import assert from 'node:assert/strict';

const rawBase = process.argv[2] || 'http://127.0.0.1:8787';
const base = rawBase.endsWith('/') ? rawBase.slice(0, -1) : rawBase;
const outFile = process.argv[3] || 'evidence/signal-acceptance.json';

async function getJson(path) {
  const t0 = Date.now();
  const res = await fetch(base + path);
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, ms: Date.now() - t0, body };
}

const radar = await getJson('/api/intel/radar?limit=25');
assert.equal(radar.status, 200, 'radar HTTP 200');
assert.ok(Array.isArray(radar.body.items) && radar.body.items.length > 0, 'radar has items');
assert.ok(radar.body.sentimentSummary && typeof radar.body.sentimentSummary.overallScore === 'number', 'radar has sentimentSummary');
assert.ok(Array.isArray(radar.body.sentimentSummary.factorBreakdown) && radar.body.sentimentSummary.factorBreakdown.length === 6, '6 factors in breakdown');

const trump = await getJson('/api/intel?q=' + encodeURIComponent('特朗普 黄仁勋') + '&sort=sentiment_abs&limit=15');
assert.equal(trump.status, 200, 'trump query HTTP 200');
assert.ok(Array.isArray(trump.body.items) && trump.body.items.length > 0, 'trump query has items');
const trumpSample = trump.body.items.find(x => x.sentiment && (x.sentiment.entities?.length > 0 || x.sentiment.signals?.length > 0)) || trump.body.items[0];

const stock = await getJson('/api/intel?q=600519&limit=20');
assert.equal(stock.status, 200, '600519 HTTP 200');
assert.ok(Array.isArray(stock.body.sourcesStatus) && stock.body.sourcesStatus.length === 7, '600519 checks 7 sources');
assert.ok(stock.body.sentimentSummary, '600519 has sentimentSummary');

const filtered = await getJson('/api/intel?q=global&factor=geopolitics&limit=10');
assert.equal(filtered.status, 200, 'factor filter HTTP 200');
assert.ok(filtered.body.items.every(x => x.sentiment?.factors?.includes('geopolitics')), 'all items match geopolitics factor');

const status = await getJson('/api/intel/status');
assert.equal(status.status, 200, 'status HTTP 200');
assert.equal(status.body.sources?.length, 7, '7 sources in status');
assert.equal(status.body.factors?.length, 6, '6 factors in status');
assert.ok(status.body.sentimentDistribution && typeof status.body.sentimentDistribution.bullish === 'number', 'sentimentDistribution present');

const report = {
  passed: true,
  base,
  testedAt: new Date().toISOString(),
  radar: {
    ms: radar.ms,
    itemCount: radar.body.items.length,
    stats: radar.body.stats,
    sourcesStatus: radar.body.sourcesStatus,
    sentimentSummary: {
      overallScore: radar.body.sentimentSummary.overallScore,
      overallLabel: radar.body.sentimentSummary.overallLabel,
      counts: radar.body.sentimentSummary.counts,
      factorBreakdown: radar.body.sentimentSummary.factorBreakdown,
      topSignalSample: radar.body.sentimentSummary.topSignals?.[0] || null
    }
  },
  trumpHuang: {
    ms: trump.ms,
    itemCount: trump.body.items.length,
    overallScore: trump.body.sentimentSummary?.overallScore,
    overallLabel: trump.body.sentimentSummary?.overallLabel,
    sample: trumpSample ? { title: trumpSample.title, sourceName: trumpSample.sourceName, sentiment: trumpSample.sentiment } : null
  },
  stock600519: {
    ms: stock.ms,
    itemCount: stock.body.items.length,
    sourcesOk: stock.body.sourcesStatus.filter(s => s.ok).length,
    sourcesTotal: stock.body.sourcesStatus.length,
    sentimentSummary: { overallScore: stock.body.sentimentSummary.overallScore, overallLabel: stock.body.sentimentSummary.overallLabel, counts: stock.body.sentimentSummary.counts }
  },
  geopoliticsFilterCount: filtered.body.items.length,
  status: {
    sourcesCount: status.body.sources.length,
    factorsCount: status.body.factors.length,
    storage: status.body.storage,
    sentimentDistribution: status.body.sentimentDistribution
  }
};
fs.writeFileSync(outFile, JSON.stringify(report, null, 2) + String.fromCharCode(10), 'utf8');
console.log(JSON.stringify(report, null, 2));
