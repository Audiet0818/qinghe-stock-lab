import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
const base=process.env.QINGHE_TEST_URL||'http://localhost:8787';
const mode=process.argv[2]||'before';
const request=async path=>{const r=await fetch(base+path,{signal:AbortSignal.timeout(45000)});assert.equal(r.status,200);return r.json();};
const state={at:new Date().toISOString(),status:await request('/api/data/status'),jobs:await request('/api/data/jobs?limit=100'),detail:await request('/api/stocks/600519?mode=live&range=1Y')};
if(mode==='after'){const before=JSON.parse(await readFile(new URL('./live-persistence-before.json',import.meta.url),'utf8'));assert.equal(state.status.storage.persistent,true);assert.equal(state.status.storage.quotes,8);assert.ok(state.status.storage.historyPoints>=before.status.storage.historyPoints);for(const j of before.jobs.items)assert.ok(state.jobs.items.some(x=>x.id===j.id),'persisted job '+j.id);assert.deepEqual(state.detail.history,before.detail.history);state.passed=true;console.log(JSON.stringify({passed:true,quotes:state.status.storage.quotes,historyPoints:state.status.storage.historyPoints,preservedJobs:before.jobs.items.length,historyEqual:true},null,2));}
await writeFile(new URL('./live-persistence-'+mode+'.json',import.meta.url),JSON.stringify(state,null,2)+'\n');
