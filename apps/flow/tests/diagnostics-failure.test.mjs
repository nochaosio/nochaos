import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile),base=process.env.POC_URL||'http://127.0.0.1:18787',sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function post(path,n){const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(n)});assert.ok(r.ok,await r.clone().text());return r.json();}
async function state(){const r=await fetch(base+'/api/continuous',{signal:AbortSignal.timeout(2000)});assert.ok(r.ok);return r.json();}
async function until(check){let s;for(let i=0;i<100;i++){s=await state();if(check(s))return s;await sleep(300);}throw new Error(JSON.stringify(s));}
const compose=(...args)=>exec('docker',['compose',...args],{cwd:new URL('..',import.meta.url),timeout:30000});
test('unavailable Kafka neither blocks status nor shows an old backlog as current',async()=>{
 await post('/api/continuous/start',{env:'prod','service.name':'checkout-api',sql:'SELECT COUNT(*) AS n FROM telemetry'});let paused=false;
 try{
  const before=await until(s=>s.progress?.available&&s.rows[0]?.n>0);
  await compose('pause','kafka');paused=true;
  await sleep(6500);
  const started=Date.now(),stale=await state();assert.ok(Date.now()-started<2000);assert.equal(stale.progress.available,false);assert.equal(stale.progress.backlog_positions,null);assert.equal(stale.progress.incoming_positions_per_second,null);
  await compose('unpause','kafka');paused=false;
  const recovered=await until(s=>s.progress?.available&&s.rows[0]?.n>before.rows[0].n);assert.equal(recovered.id,before.id);
 }finally{if(paused)await compose('unpause','kafka');await post('/api/continuous/stop',{});await until(s=>s.phase==='stopped');}
});
