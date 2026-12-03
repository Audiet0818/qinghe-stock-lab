import assert from 'node:assert/strict';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { createApp } from '../backend/app.js';
const app=createApp({liveDbPath:':memory:'});
const server=app.listen(0,'127.0.0.1');await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const evidence={checkedAt:new Date().toISOString(),storage:'isolated in-memory SQLite; no prewarm'};
try{
 const read=async path=>{const t=performance.now();const r=await fetch(base+path,{signal:AbortSignal.timeout(45000)});const body=await r.json();assert.equal(r.status,200,JSON.stringify(body));return{ms:Number((performance.now()-t).toFixed(2)),body};};
 evidence.cold=await read('/api/stocks/600519?mode=live&range=1Y');
 evidence.warm=await read('/api/stocks/600519?mode=live&range=1W');
 assert.equal(evidence.cold.body.dataSource,'tencent');assert.equal(evidence.cold.body.metadata.cache,'miss');assert.equal(evidence.warm.body.metadata.cache,'hit');
 assert.equal(evidence.cold.body.history.length,252);assert.deepEqual(evidence.warm.body.history,evidence.cold.body.history.slice(-5));
 evidence.passed=true;console.log(JSON.stringify({passed:true,coldMs:evidence.cold.ms,warmMs:evidence.warm.ms,coldCache:evidence.cold.body.metadata.cache,warmCache:evidence.warm.body.metadata.cache,price:evidence.cold.body.stock.price,asOf:evidence.cold.body.asOf},null,2));
}catch(e){evidence.passed=false;evidence.error=e.stack;process.exitCode=1;console.error(e);}finally{await app.locals.liveApi.close();await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));await writeFile(new URL('./live-cold-cache.json',import.meta.url),JSON.stringify(evidence,null,2)+'\n');}
