import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
const base=process.env.POC_URL||'http://127.0.0.1:18787';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function post(path,body){const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
async function state(){return (await fetch(base+'/api/continuous')).json();}
async function until(check){const deadline=Date.now()+60000;let s;while(Date.now()<deadline){s=await state();assert.notEqual(s.phase,'failed',JSON.stringify(s));if(check(s))return s;await sleep(300);}throw new Error('Timeout: '+JSON.stringify(s));}
async function logs(service,count,value=2){const now=BigInt(Date.now())*1000000n;const body={resourceLogs:[{resource:{attributes:[{key:'service.name',value:{stringValue:service}},{key:'deployment.environment.name',value:{stringValue:'test'}}]},scopeLogs:[{logRecords:Array.from({length:count},(_,i)=>({timeUnixNano:String(now+BigInt(i)*1000000n),body:{stringValue:'controlled-'+i},attributes:[{key:'test.value',value:{intValue:String(value)}}]}))}]}]};const r=await post('/v1/logs',body);assert.equal(r.status,200,JSON.stringify(r));}
const sql='SELECT event_id, service, source_offset, filter_version, source_partition FROM telemetry';
test('capture stops at the configured limit and SQL uses exactly the capture',async()=>{
 const s=await post('/api/stream/start',{source:'synthetic',env:'prod',seconds:5,rate:100,max_rows:7,max_bytes:1048576});assert.equal(s.status,202);
 let done;for(let i=0;i<100;i++){done=await(await fetch(base+'/api/stream/'+s.body.id)).json();if(['completed','failed'].includes(done.phase))break;await sleep(200);}
 assert.equal(done.phase,'completed',JSON.stringify(done));assert.equal(done.reason,'max_rows');assert.equal(done.captured,7);assert.equal(done.rows.length,7);assert.ok(done.retained_bytes<=1048576);
 const a=await post('/api/run',{capture_id:done.capture_id,sql:'SELECT COUNT(*) AS n FROM telemetry'});const b=await post('/api/run',{capture_id:done.capture_id,sql:'SELECT COUNT(*) AS n FROM telemetry'});assert.equal(a.status,200);assert.deepEqual(a.body.rows,[{n:7}]);assert.deepEqual(a.body.rows,b.body.rows);
 for(const max_rows of [0,10001,1.5])assert.equal((await post('/api/stream/start',{env:'prod',max_rows})).status,400);
});
test('native stream: filter in the same job, versioned SQL with replay, an error keeps the version',async()=>{
 const prefix='integration-'+Date.now(),a=prefix+'-a',b=prefix+'-b';
 const start=await post('/api/continuous/start',{env:'test','service.name':a,sql});assert.equal(start.status,202,JSON.stringify(start));
 try{
  await logs(a,10);const first=await until(s=>s.rows.length===10);assert.ok(first.job_id);assert.ok(first.rows.every(r=>r.service===a&&r.filter_version===1));
  assert.equal((await post('/api/continuous/start',{env:'test',sql})).status,409);
  const invalid=await post('/api/continuous/sql',{sql:'SELECT missing_field FROM telemetry'});assert.equal(invalid.status,400);assert.equal((await state()).job_id,first.job_id);assert.equal((await state()).version,1);
  const rule=await post('/api/continuous/filter',{env:'test','service.name':b});assert.equal(rule.status,202,JSON.stringify(rule));
  await logs(a,4);await logs(b,7);const changed=await until(s=>s.rows.length===17&&s.filter_version===2);assert.equal(changed.job_id,first.job_id);assert.ok(changed.rows.filter(r=>r.service===b).every(r=>r.filter_version===2&&r.source_offset>rule.body.rule_offsets[r.source_partition]));
  assert.ok(changed.rows.filter(r=>r.service===a).every(r=>r.source_offset<rule.body.rule_offsets[r.source_partition]));
  const version=await post('/api/continuous/sql',{sql:'SELECT service, filter_version, COUNT(*) AS n FROM telemetry GROUP BY service, filter_version'});assert.equal(version.status,202,JSON.stringify(version));
  const replayed=await until(s=>s.version===2&&s.rows.length===2&&s.rows.reduce((sum,r)=>sum+r.n,0)===17);assert.notEqual(replayed.job_id,first.job_id);assert.equal(replayed.start_offset,first.start_offset);assert.deepEqual(replayed.rows.map(r=>r.n).sort((a,b)=>a-b),[7,10]);
  await logs(b,3);const updated=await until(s=>s.rows.length===2&&s.rows.reduce((sum,r)=>sum+r.n,0)===20);assert.equal(updated.version,2);
  await mkdir('artifacts',{recursive:true});await writeFile('artifacts/continuous-result.json',JSON.stringify({first,changed,replayed,updated},null,2));
 }finally{await post('/api/continuous/stop',{});await until(s=>s.phase==='stopped');}
});
test('continuous routes reject external origins and invalid types',async()=>{
 assert.equal((await fetch(base+'/api/continuous/start',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://untrusted.example'},body:'{}'})).status,403);
 assert.equal((await fetch(base+'/api/continuous/start',{method:'POST',body:'{}'})).status,415);
 assert.equal((await post('/api/continuous/start',{sql})).status,400);
});
