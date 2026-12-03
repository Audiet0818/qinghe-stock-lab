import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
const base='https://qinghe-stock-lab.onrender.com';
const result={observedAt:new Date().toISOString(),base,checks:[]};
async function get(path,options){const r=await fetch(base+path,{...options,signal:AbortSignal.timeout(60000)});const body=await r.json();assert.equal(r.ok,true,path+' '+JSON.stringify(body));return {status:r.status,body};}
try{
const health=await get('/api/health?mode=live');assert.equal(health.body.status,'ok');result.health=health;
const demo=await get('/api/stocks?mode=demo');assert.equal(demo.body.items.length,12);result.checks.push('demo12');
const list=await get('/api/stocks?mode=live');assert.equal(list.body.items.length,8);result.checks.push('live8');
const detail=await get('/api/stocks/600519?mode=live&range=1Y');assert.equal(detail.body.dataSource,'tencent');assert.equal(detail.body.history.length,252);assert.ok(detail.body.stock.price>0);result.detail={price:detail.body.stock.price,asOf:detail.body.asOf,historyPoints:252,metadata:detail.body.metadata};
const short=await get('/api/stocks/600519?mode=live&range=1W');assert.deepEqual(short.body.history,detail.body.history.slice(-5));assert.equal(short.body.metadata.cache,'hit');result.checks.push('real252And5CacheHit');
const refresh=await get('/api/data/refresh',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({})});assert.equal(refresh.status,202);const id=refresh.body.job.id;let job;for(let i=0;i<90;i++){const jobs=await get('/api/data/jobs?limit=30');job=jobs.body.items.find(j=>j.id===id);if(job&&!['running','queued'].includes(job.status))break;await new Promise(r=>setTimeout(r,1000));}assert.equal(job?.status,'success');assert.equal(job.successCount,8);result.job=job;
result.status=(await get('/api/data/status')).body;assert.equal(result.status.storage.persistent,false);assert.equal(result.status.storage.quotes,8);assert.equal(result.status.storage.historyPoints,2560);assert.equal(result.status.scheduler.enabled,true);result.passed=true;console.log(JSON.stringify({passed:true,base,detail:result.detail,storage:result.status.storage,jobStatus:job.status},null,2));
}catch(error){result.passed=false;result.error=error.stack;console.error(error);process.exitCode=1;}finally{await writeFile(new URL('./cloud-acceptance.json',import.meta.url),JSON.stringify(result,null,2)+'\n');}
