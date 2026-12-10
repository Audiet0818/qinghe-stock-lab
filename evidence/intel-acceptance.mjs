import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const base = (process.argv[2] || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const outFile = process.argv[3] ? path.resolve(process.argv[3]) : path.join(HERE, 'intel-acceptance.json');

async function req(urlPath, opts = {}) {
  const t0 = performance.now();
  const res = await fetch(base + urlPath, { ...opts, signal: AbortSignal.timeout(45000) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, ms: Math.round(performance.now() - t0), json, text };
}

function assert(cond, msg) {
  if (!cond) throw new Error('ASSERTION FAILED: ' + msg);
}

const r1 = await req('/api/intel?q=600519&refresh=1&limit=20');
assert(r1.status === 200, '600519 refresh status=' + r1.status + ' body=' + r1.text.slice(0, 200));
assert(Array.isArray(r1.json?.items) && r1.json.items.length > 0, '600519 items empty');
assert(r1.json.sourcesStatus?.some((s) => s.ok), '600519 no ok source');

const r2 = await req('/api/intel?q=600519&limit=20');
assert(r2.status === 200, '600519 cached status=' + r2.status);
assert(r2.json?.metadata?.cache === 'hit', '600519 expected cache hit, got ' + r2.json?.metadata?.cache);

const rKw = await req('/api/intel?q=' + encodeURIComponent('白酒') + '&refresh=1&limit=15');
assert(rKw.status === 200, 'keyword status=' + rKw.status);
assert(rKw.json?.queryType === 'keyword', 'expected queryType=keyword, got ' + rKw.json?.queryType);
assert(Array.isArray(rKw.json?.items) && rKw.json.items.length > 0, 'keyword items empty');

const r300750 = await req('/api/intel?q=300750&sort=relevance&limit=15');
assert(r300750.status === 200, '300750 status=' + r300750.status);
assert(Array.isArray(r300750.json?.items) && r300750.json.items.length > 0, '300750 items empty');

const rCollect = await req('/api/intel/collect', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: '000001' }),
});
assert(rCollect.status === 202, 'collect status=' + rCollect.status);
const jobId = rCollect.json?.job?.id;
assert(typeof jobId === 'string' && jobId.length > 0, 'missing jobId');

let finalJob = null;
const deadline = Date.now() + 60000;
while (Date.now() < deadline) {
  const rJobs = await req('/api/intel/jobs?limit=20');
  assert(rJobs.status === 200, 'jobs status=' + rJobs.status);
  finalJob = rJobs.json?.items?.find((j) => j.id === jobId) || null;
  if (finalJob && ['success', 'partial', 'failed'].includes(finalJob.status)) break;
  await new Promise((r) => setTimeout(r, 800));
}
assert(finalJob && (finalJob.status === 'success' || finalJob.status === 'partial'), 'job not ok: ' + JSON.stringify(finalJob));

const rStatus = await req('/api/intel/status');
assert(rStatus.status === 200, 'status code=' + rStatus.status);
assert(rStatus.json?.storage?.engine === 'SQLite', 'expected SQLite');
assert((rStatus.json?.storage?.totalItems ?? 0) > 0, 'storage.totalItems=0');

const sampleCleaned = r1.json.items.find((it) => Array.isArray(it.cleaningRules) && it.cleaningRules.length > 0) || r1.json.items[0];
const report = {
  passed: true,
  base,
  testedAt: new Date().toISOString(),
  stock600519: {
    freshMs: r1.ms,
    cachedMs: r2.ms,
    cacheHit: r2.json.metadata.cache,
    itemCount: r1.json.items.length,
    stats: r1.json.stats,
    sourcesStatus: r1.json.sourcesStatus,
    sampleComparison: {
      id: sampleCleaned.id,
      source: sampleCleaned.source,
      mergedSources: sampleCleaned.mergedSources,
      rawTitle: sampleCleaned.rawTitle,
      title: sampleCleaned.title,
      rawPublishedAt: sampleCleaned.rawPublishedAt,
      publishedAt: sampleCleaned.publishedAt,
      cleaningRules: sampleCleaned.cleaningRules,
      relevanceScore: sampleCleaned.relevanceScore,
      heatScore: sampleCleaned.heatScore,
    },
  },
  keywordBaijiu: {
    ms: rKw.ms,
    queryType: rKw.json.queryType,
    itemCount: rKw.json.items.length,
    stats: rKw.json.stats,
    sourcesStatus: rKw.json.sourcesStatus,
  },
  stock300750: {
    ms: r300750.ms,
    itemCount: r300750.json.items.length,
  },
  manualCollectJob: finalJob,
  status: rStatus.json,
};

fs.writeFileSync(outFile, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(report, null, 2));
