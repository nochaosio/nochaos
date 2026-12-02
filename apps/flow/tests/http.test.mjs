import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
const base=process.env.POC_URL||'http://127.0.0.1:18787';
const rows=JSON.parse(await readFile(new URL('../examples/telemetry.json',import.meta.url),'utf8'));
const evidence=[];
async function run(sql,input=rows){const r=await fetch(base+'/api/run',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sql,rows:input})});return {status:r.status,body:await r.json()};}
test('health and local files',async()=>{
  const health=await (await fetch(base+'/api/health')).json();assert.equal(health.engine,'Apache Flink');assert.equal(health.mode,'bounded-batch');
  for(const path of ['/','/app.js','/style.css','/wordmark.js'])assert.equal((await fetch(base+path)).status,200,path);
  assert.equal((await fetch(base+'/not-found')).status,404);
});
test('enriches in real Flink and keeps the event_id match',async()=>{
  const result=await run("SELECT event_id, service, ROUND(duration_ms/1000, 3) AS duration_s, CASE WHEN status_code >= 500 THEN 'error' ELSE 'ok' END AS health FROM telemetry");
  assert.equal(result.status,200,JSON.stringify(result.body));assert.match(result.body.job_id,/^[a-f0-9]{32}$/);assert.equal(result.body.input_count,3);assert.equal(result.body.rows.length,3);
  assert.deepEqual(result.body.rows.find(r=>r.event_id==='evt-error'),{event_id:'evt-error',service:'checkout-api',duration_s:0.6,health:'error'});assert.match(result.body.plan,/Optimized Execution Plan/);
  evidence.push({case:'enrich',input:rows,result:result.body});
});
test('filters records and accepts empty output',async()=>{
  const result=await run('SELECT event_id FROM telemetry WHERE status_code >= 500');assert.equal(result.status,200);assert.deepEqual(result.body.rows,[{event_id:'evt-error'}]);evidence.push({case:'filter',result:result.body});
  const empty=await run('SELECT event_id FROM telemetry WHERE status_code > 900');assert.equal(empty.status,200);assert.deepEqual(empty.body.rows,[]);
});
test('aggregates services over the batch',async()=>{
  const result=await run('SELECT service, COUNT(*) AS requests, AVG(duration_ms) AS avg_ms FROM telemetry GROUP BY service');
  assert.equal(result.status,200,JSON.stringify(result.body));assert.deepEqual(result.body.rows.find(r=>r.service==='checkout-api'),{service:'checkout-api',requests:2,avg_ms:350});evidence.push({case:'aggregate',result:result.body});
});
test('extracts JSON attributes with Flink SQL',async()=>{
  const result=await run("SELECT event_id, JSON_VALUE(attributes, '$.method') AS http_method FROM telemetry WHERE status_code >= 500");assert.equal(result.status,200,JSON.stringify(result.body));assert.deepEqual(result.body.rows,[{event_id:'evt-error',http_method:'POST'}]);evidence.push({case:'json',result:result.body});
});
test('rejects invalid SQL, DDL, scripts, types and out-of-range batches',async()=>{
  for(const sql of ['SELECT missing_column FROM telemetry','DROP TABLE telemetry','SELECT * FROM telemetry; DROP TABLE telemetry','SELEC broken']){
    const result=await run(sql);assert.equal(result.status,400,JSON.stringify(result.body));assert.equal(typeof result.body.error,'string');
  }
  for(const input of [[],Array.from({length:65},()=>({})),[{duration_ms:'slow'}],[{status_code:200.5}],[{event_time:'nope'}]])assert.equal((await run('SELECT * FROM telemetry',input)).status,400);
});
test('content type, origin and size are limited',async()=>{
  assert.equal((await fetch(base+'/api/run',{method:'POST',body:'{}'})).status,415);
  assert.equal((await fetch(base+'/api/run',{method:'POST',headers:{'Content-Type':'application/json'},body:'{bad'})).status,400);
  assert.equal((await fetch(base+'/api/run',{method:'POST',headers:{'Content-Type':'application/json','Origin':'https://other.example'},body:'{}'})).status,403);
  assert.equal((await fetch(base+'/api/run',{method:'POST',headers:{'Content-Type':'application/json'},body:' '.repeat(262145)})).status,413);
});
test('limits output and never runs two jobs at once',async()=>{
  const capped=await run('SELECT a.event_id FROM telemetry a CROSS JOIN telemetry b CROSS JOIN telemetry c CROSS JOIN telemetry d CROSS JOIN telemetry e');
  assert.equal(capped.status,200,JSON.stringify(capped.body));assert.equal(capped.body.rows.length,200);assert.equal(capped.body.truncated,true);
  const attempts=await Promise.all([run('SELECT * FROM telemetry'),run('SELECT * FROM telemetry')]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,429]);
});
test('records evidence of real inputs and outputs',async()=>{
  await mkdir('artifacts',{recursive:true});await writeFile('artifacts/http-results.json',JSON.stringify({at:new Date().toISOString(),base,evidence},null,2));assert.equal(evidence.length,4);
});
