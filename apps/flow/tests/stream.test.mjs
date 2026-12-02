import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
const base=process.env.POC_URL||'http://127.0.0.1:18787';
async function post(path,data){const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});return {status:r.status,body:await r.json()};}
async function until(id,predicate){const end=Date.now()+40000;while(Date.now()<end){const r=await fetch(base+'/api/stream/'+id);assert.equal(r.status,200);const s=await r.json();assert.notEqual(s.phase,'failed',s.error);if(predicate(s))return s;await new Promise(r=>setTimeout(r,250));}throw new Error('Stream did not reach the expected state');}
test('stream validates filter, rate and window',async()=>{
 for(const config of [{},{env:'prod',rate:100001},{env:'prod',seconds:61},{env:'prod',rate:1.5}])assert.equal((await post('/api/stream/start',config)).status,400);
 assert.equal((await fetch(base+'/api/stream/unknown')).status,404);
});
test('Flink streaming: counters, slice and a reproducible query',async()=>{
 const start=await post('/api/stream/start',{env:'prod',rate:100,seconds:2,max_rows:1000});assert.equal(start.status,202,JSON.stringify(start.body));
 assert.equal((await post('/api/stream/start',{env:'prod'})).status,429);
 assert.equal((await post('/api/run',{sql:'SELECT * FROM telemetry',rows:[{}]})).status,429);
 const done=await until(start.body.id,s=>s.phase==='completed');assert.equal(done.scanned,200);assert.equal(done.matched,160);assert.equal(done.captured,160);assert.equal(done.omitted,0);assert.equal(done.counts_complete,true);assert.ok(done.job_id);assert.ok(done.elapsed_ms>0);await new Promise(r=>setTimeout(r,200));assert.equal((await(await fetch(base+'/api/stream/'+start.body.id)).json()).elapsed_ms,done.elapsed_ms);
 const out=await post('/api/run',{capture_id:done.capture_id,sql:'SELECT COUNT(*) AS n FROM telemetry'});assert.equal(out.status,200,JSON.stringify(out.body));assert.equal(out.body.rows[0].n,160);
 await mkdir('artifacts',{recursive:true});await writeFile('artifacts/stream-result.json',JSON.stringify({capture:done,query:out.body},null,2));
});
test('a manual stop keeps what was already captured',async()=>{
 const start=await post('/api/stream/start',{env:'prod',rate:100,seconds:10,max_rows:1000});assert.equal(start.status,202);
 const before=await until(start.body.id,s=>s.scanned>0);assert.equal(before.phase,'capturing');
 const stop=await post('/api/stream/'+start.body.id+'/stop',{});assert.equal(stop.status,202);
 const done=await until(start.body.id,s=>s.phase==='stopped');assert.ok(done.scanned<1000);assert.ok(done.captured>0);assert.equal(done.counts_complete,false);assert.equal(done.reason,'user');
 const out=await post('/api/run',{capture_id:done.capture_id,sql:'SELECT COUNT(*) AS n FROM telemetry'});assert.equal(out.status,200);assert.equal(out.body.rows[0].n,done.captured);
});
