import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
const base=process.env.POC_URL||'http://127.0.0.1:18787';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function status(){return (await fetch(base+'/api/ingest/status')).json();}
async function post(path,body){const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
test('20 resources send OTLP continuously, including all three signals',async()=>{
 let before;for(let i=0;i<20;i++){before=await status();if(before.resources.length>=20)break;await sleep(500);}
 assert.ok(before.resources.length>=20);assert.ok(before.signals.span>0&&before.signals.log>0&&before.signals.metric>0);
 assert.equal(new Set(before.resources.map(r=>r.instance)).size,before.resources.length);
 await sleep(1500);const after=await status();assert.ok(after.received>before.received);assert.equal(after.resources.filter(r=>r.instance.startsWith("fake-resource-")&&Date.now()-r.last_seen_ms<10000).length,20);assert.ok(after.buffered<=4096);
});
test('real OTLP capture in Flink and a query over the slice',async()=>{
 const start=await post('/api/stream/start',{source:'otlp',env:'prod','service.name':'checkout-api',seconds:3,rate:200});assert.equal(start.status,202,JSON.stringify(start.body));
 let done;const end=Date.now()+40000;
 while(Date.now()<end){done=await (await fetch(base+'/api/stream/'+start.body.id)).json();assert.notEqual(done.phase,'failed',done.error);if(['completed','stopped'].includes(done.phase))break;await sleep(500);}
 assert.equal(done.phase,'completed',JSON.stringify(done));assert.equal(done.source,'otlp');assert.ok(done.captured>0);assert.equal(done.source_lost,0);assert.ok(done.rows.every(r=>r.service==='checkout-api'&&r.environment==='prod'&&r.attributes['service.instance.id']==='fake-resource-01'));
 assert.deepEqual([...new Set(done.rows.map(r=>r.signal))].sort(),['log','metric','span']);
 const query=await post('/api/run',{capture_id:done.capture_id,sql:'SELECT signal, COUNT(*) AS n FROM telemetry GROUP BY signal'});assert.equal(query.status,200,JSON.stringify(query.body));assert.equal(query.body.rows.reduce((n,r)=>n+r.n,0),done.captured);
 await mkdir('artifacts',{recursive:true});await writeFile('artifacts/otlp-result.json',JSON.stringify({capture:done,query:query.body,ingestion:await status()},null,2));
});
test('rejects invalid OTLP payloads and unsupported transports',async()=>{
 assert.equal((await post('/v1/traces',{rows:[]})).status,400);
 assert.equal((await fetch(base+'/v1/traces',{method:'POST',headers:{'Content-Type':'application/x-protobuf'},body:'invalid'})).status,415);
 assert.equal((await fetch(base+'/v1/logs',{method:'POST',headers:{'Content-Type':'application/json','Origin':'https://other.example'},body:'{}'})).status,403);
});
