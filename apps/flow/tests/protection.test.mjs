import test from 'node:test';
import assert from 'node:assert/strict';
const base=process.env.POC_URL||'http://127.0.0.1:18787',sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function post(path,n){const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(n)});return {status:r.status,body:await r.json()};}
async function state(){return(await fetch(base+'/api/continuous')).json();}
async function until(check){let s;const end=Date.now()+60000;while(Date.now()<end){s=await state();assert.notEqual(s.phase,'failed',JSON.stringify(s));if(check(s))return s;await sleep(150);}throw new Error(JSON.stringify(s));}
async function start(service,sql,budget={}){const r=await post('/api/continuous/start',{env:'protection','service.name':service,sql,budget});assert.equal(r.status,202,JSON.stringify(r));}
async function stop(){await post('/api/continuous/stop',{});await until(s=>s.phase==='stopped');}
async function send(service,count,body='guard-test'){const r=await post('/v1/logs',{resourceLogs:[{resource:{attributes:[{key:'service.name',value:{stringValue:service}},{key:'deployment.environment.name',value:{stringValue:'protection'}}]},scopeLogs:[{logRecords:Array.from({length:count},()=>({timeUnixNano:String(BigInt(Date.now())*1000000n),body:{stringValue:body}}))}]}]});assert.equal(r.status,200,JSON.stringify(r));}
test('global cardinality stops before admitting the fourth key',async()=>{
 const service='keys-'+Date.now();await start(service,'SELECT event_id, COUNT(*) AS n FROM telemetry GROUP BY event_id',{max_state_keys:3});
 try{await send(service,500);const s=await until(s=>s.phase==='limited');assert.equal(s.limit_reason,'max_state_keys');assert.equal(s.matched,3);assert.equal(s.query_guard.key_combinations,3);assert.ok(s.rows.length<=3);assert.equal(s.result_complete,false);}finally{await stop();}
});
test('key bytes are also limited before aggregation',async()=>{
 const service='key-bytes-'+Date.now();await start(service,'SELECT body, COUNT(*) AS n FROM telemetry GROUP BY body',{max_state_key_bytes:1024});
 try{await send(service,1,'z'.repeat(1500));const s=await until(s=>s.phase==='limited');assert.equal(s.limit_reason,'max_state_key_bytes');assert.equal(s.matched,0);assert.equal(s.query_guard.key_combinations,0);}finally{await stop();}
});
test('repeated keys continue; an expensive plan is rejected without replacing the job',async()=>{
 const service='same-key-'+Date.now();await start(service,'SELECT service, COUNT(*) AS n FROM telemetry GROUP BY service',{max_state_keys:1});
 try{await send(service,500);const before=await until(s=>s.rows[0]?.n===500);assert.equal(before.query_guard.key_combinations,1);
 for(const sql of ['SELECT COUNT(DISTINCT event_id) FROM telemetry','SELECT service, LISTAGG(event_id) FROM telemetry GROUP BY service','SELECT * FROM telemetry ORDER BY duration_ms LIMIT 10','SELECT MAX(n) FROM (SELECT event_id, COUNT(*) AS n FROM telemetry GROUP BY event_id)']){const r=await post('/api/continuous/sql',{sql});assert.equal(r.status,400,JSON.stringify(r));assert.equal((await state()).job_id,before.job_id);}
 await send(service,500);const after=await until(s=>s.rows[0]?.n===1000);assert.equal(after.query_guard.key_combinations,1);assert.equal(after.version,1);
 }finally{await stop();}
});
test('real rates and backlog are exposed without confusing reads with SQL completion',async()=>{
 const service='progress-'+Date.now();await start(service,'SELECT COUNT(*) AS n FROM telemetry');
 try{
  await until(s=>s.progress?.available&&s.phase==='running');
  for(let i=0;i<20;i++)await send(service,500);
  const measured=await until(s=>s.progress?.read_events_per_second>0&&s.progress?.incoming_positions_per_second>0&&s.matched===10000);
  assert.ok(measured.progress.backlog_positions>=0);assert.ok(measured.progress.last_read_delay_ms>=0);assert.ok(measured.progress.last_read_at>0);assert.match(measured.progress.scope,/not SQL completion/);
  const complete=await until(s=>s.rows[0]?.n===10000);assert.ok(complete.progress.output_updated_at>0);assert.ok(complete.progress.output_age_ms>=0);assert.ok(complete.sql_elapsed_ms>0);assert.ok(complete.session_elapsed_ms>=complete.sql_elapsed_ms);
  await post('/api/continuous/sql',{sql:'SELECT service, COUNT(*) AS n FROM telemetry GROUP BY service'});
  const replayed=await until(s=>s.version===2&&s.rows[0]?.n===10000&&s.progress?.available);assert.ok(replayed.progress.read_events_per_second>=0);assert.equal(replayed.query_guard.key_combinations,1);
 }finally{await stop();assert.equal((await state()).progress.active,false);assert.equal((await state()).progress.read_events_per_second,null);const elapsed=(await state()).sql_elapsed_ms;await sleep(200);assert.equal((await state()).sql_elapsed_ms,elapsed);}
});
test('invalid key budgets are rejected',async()=>{
 for(const budget of [{max_state_keys:0},{max_state_keys:100001},{max_state_key_bytes:1023}])assert.equal((await post('/api/continuous/start',{env:'prod',sql:'SELECT COUNT(*) FROM telemetry',budget})).status,400);
});
