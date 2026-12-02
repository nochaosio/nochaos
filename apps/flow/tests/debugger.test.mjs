// Debugger features: predicate filter, correlation columns, drill-down samples, percentiles,
// lookback captures and exports. Runs against the real lab; uses the single continuous session.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
const base=process.env.POC_URL||'http://127.0.0.1:18787',sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function post(path,body){const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
async function state(){return (await fetch(base+'/api/continuous')).json();}
async function until(check,timeout=60000){const end=Date.now()+timeout;let s;while(Date.now()<end){s=await state();assert.notEqual(s.phase,'failed',JSON.stringify(s));if(check(s))return s;await sleep(250);}throw new Error('Timeout: '+JSON.stringify(s).slice(0,800));}
async function stop(){await post('/api/continuous/stop',{});await until(s=>s.phase==='stopped');}
const now=()=>BigInt(Date.now())*1000000n;
function resource(service,env){return {attributes:[{key:'service.name',value:{stringValue:service}},{key:'deployment.environment.name',value:{stringValue:env}}]};}
async function spans(service,env,list){const body={resourceSpans:[{resource:resource(service,env),scopeSpans:[{spans:list.map((s,i)=>({traceId:s.trace||('t'+i).padStart(32,'0'),spanId:('s'+i).padStart(16,'0'),name:s.name||'GET /v1/orders',startTimeUnixNano:String(now()-BigInt(s.ms||10)*1000000n),endTimeUnixNano:String(now()),status:{code:s.error?2:1},attributes:[{key:'http.response.status_code',value:{intValue:String(s.status||200)}},{key:'http.route',value:{stringValue:s.route||'/v1/orders'}}]}))}]}]};const r=await post('/v1/traces',body);assert.equal(r.status,200,JSON.stringify(r.body));}
async function logs(service,env,list){const body={resourceLogs:[{resource:resource(service,env),scopeLogs:[{logRecords:list.map(l=>({timeUnixNano:String(now()),severityText:l.severity||'INFO',body:{stringValue:l.body||'ok'},traceId:l.trace}))}]}]};const r=await post('/v1/logs',body);assert.equal(r.status,200,JSON.stringify(r.body));}
const evidence={};

test('condition validation explains errors with a position and accepts the full grammar',async()=>{
 for(const where of ["status_code >= 500","attributes.http.route LIKE '/v1/%' AND severity IN ('ERROR','FATAL')","body ILIKE '%timeout%' OR duration_ms BETWEEN 300 AND 900","trace_id IS NOT NULL AND NOT (signal = 'metric')","metric REGEXP '^GET '"]){
  const r=await post('/api/where/validate',{where});assert.equal(r.status,200);assert.equal(r.body.valid,true,where);
 }
 for(const where of ["status_code >","servico = 'a'","service LIKE 5","DROP TABLE telemetry"]){const r=await post('/api/where/validate',{where});assert.equal(r.body.valid,false,where);assert.match(r.body.error,/position/);}
 assert.equal((await post('/api/continuous/start',{env:'x',where:'status_code >',sql:'SELECT * FROM telemetry'})).status,400);
 assert.equal((await post('/api/stream/start',{where:'status_code >'})).status,400);
});

test('streaming: condition in the versioned filter, correlation columns and per-event drill-down',async()=>{
 const service='dbg-'+Date.now(),env='debugger';
 const start=await post('/api/continuous/start',{env,'service.name':service,where:"status_code >= 500 OR severity = 'ERROR'",sql:'SELECT event_id, signal, trace_id, span_status, severity, body, status_code, filter_version FROM telemetry'});
 assert.equal(start.status,202,JSON.stringify(start.body));assert.equal(start.body.where,"status_code >= 500 OR severity = 'ERROR'");assert.match(start.body.filter,/^env=debugger AND service.name=/);
 try{
  await until(s=>s.phase==='running');
  const trace='a'.repeat(32);
  await spans(service,env,[{status:200},{status:503,error:true,trace},{status:200},{status:500,error:true}]);
  await logs(service,env,[{severity:'INFO',body:'fine'},{severity:'ERROR',body:'upstream timeout',trace}]);
  const first=await until(s=>s.rows.length===3);
  assert.deepEqual(first.rows.map(r=>r.signal).sort(),['log','span','span']);
  const errorSpan=first.rows.find(r=>r.trace_id===trace&&r.signal==='span'),errorLog=first.rows.find(r=>r.signal==='log');
  assert.equal(errorSpan.span_status,'ERROR');assert.equal(errorSpan.status_code,503);assert.equal(errorLog.severity,'ERROR');assert.equal(errorLog.body,'upstream timeout');assert.equal(errorLog.trace_id,trace);
  assert.equal(first.columns.includes('event_time'),false);
  // Drill-down of a stateless row returns the originating event.
  const sample=await post('/api/continuous/samples',{row:errorSpan});assert.equal(sample.status,200,JSON.stringify(sample.body));assert.equal(sample.body.mode,'event');assert.equal(sample.body.available,true);assert.equal(sample.body.event.event_id,errorSpan.event_id);assert.equal(sample.body.event.attributes['http.route'],'/v1/orders');
  // Live filter change with a condition only on routes keeps the job.
  const rule=await post('/api/continuous/filter',{env,'service.name':service,where:"attributes.http.route LIKE '/v1/pay%'"});assert.equal(rule.status,202,JSON.stringify(rule.body));
  await until(s=>s.filter_version===2);
  await spans(service,env,[{status:200,route:'/v1/payments'},{status:503,error:true,route:'/v1/orders'}]);
  const second=await until(s=>s.rows.length===4);assert.equal(second.job_id,first.job_id);
  const v2=second.rows.filter(r=>r.filter_version===2);assert.equal(v2.length,1);assert.equal(v2[0].status_code,200);
  evidence.predicate={first,second,sample:sample.body};
 }finally{await stop();}
});

test('streaming: approximate percentiles and per-group drill-down',async()=>{
 const service='pct-'+Date.now(),env='debugger';
 const start=await post('/api/continuous/start',{env,'service.name':service,sql:"SELECT service, signal, COUNT(*) AS n, ROUND(P50(duration_ms), 1) AS p50, ROUND(P95(duration_ms), 1) AS p95, ROUND(PERCENTILE(duration_ms, 0.99), 1) AS p99 FROM telemetry WHERE signal = 'span' GROUP BY service, signal"});
 assert.equal(start.status,202,JSON.stringify(start.body));
 try{
  await until(s=>s.phase==='running');
  await spans(service,env,Array.from({length:100},(_,i)=>({ms:(i+1)*10})));
  const s=await until(s=>s.rows[0]?.n===100);const row=s.rows[0];
  assert.ok(row.p50>=400&&row.p50<=600,'p50='+row.p50);assert.ok(row.p95>=850&&row.p95<=1000,'p95='+row.p95);assert.ok(row.p99>=row.p95,'p99='+row.p99);
  assert.deepEqual(s.query_guard.keys.map(k=>k.field),['service','signal']);
  const group=await post('/api/continuous/samples',{row});assert.equal(group.status,200,JSON.stringify(group.body));assert.equal(group.body.mode,'group');assert.equal(group.body.available,true);assert.equal(group.body.seen,100);assert.equal(group.body.samples.length,3);assert.ok(group.body.samples.every(e=>e.service===service&&e.signal==='span'));
  // Group keys missing from the output are reported, not guessed.
  const missing=await post('/api/continuous/samples',{row:{n:100}});assert.equal(missing.body.available,false);assert.match(missing.body.reason,/GROUP BY/);
  const invalid=await post('/api/continuous/sql',{sql:'SELECT service, COUNT(DISTINCT trace_id) FROM telemetry GROUP BY service'});assert.equal(invalid.status,400);assert.match(invalid.body.error,/P95/);
  evidence.percentiles={row,group:group.body};
 }finally{await stop();}
});

test('a window with a percentile maps the output back to its bucket',async()=>{
 const service='win-'+Date.now(),env='debugger',time=Math.floor(Date.now()/10000)*10000+10000;
 const start=await post('/api/continuous/start',{env,'service.name':service,sql:"SELECT window_start, window_end, service, COUNT(*) AS n, ROUND(P95(duration_ms), 1) AS p95 FROM TABLE(TUMBLE(TABLE telemetry, DESCRIPTOR(event_ts), INTERVAL '10' SECOND)) GROUP BY window_start, window_end, service"});
 assert.equal(start.status,202,JSON.stringify(start.body));
 try{
  await until(s=>s.phase==='running');
  const body={resourceSpans:[{resource:resource(service,env),scopeSpans:[{spans:Array.from({length:10},(_,i)=>({traceId:'b'.repeat(32),spanId:'c'.repeat(16),name:'w',startTimeUnixNano:String(BigInt(time+i)*1000000n-BigInt((i+1)*20)*1000000n),endTimeUnixNano:String(BigInt(time+i)*1000000n),status:{code:1}}))}]}]};
  assert.equal((await post('/v1/traces',body)).status,200);
  await until(s=>s.matched===10);
  await post('/v1/logs',{resourceLogs:[{resource:resource(service+'-clock',env),scopeLogs:[{logRecords:Array.from({length:500},()=>({timeUnixNano:String(BigInt(time+30000)*1000000n),body:{stringValue:'advance'}}))}]}]});
  const s=await until(s=>s.rows.length===1,45000);assert.equal(s.rows[0].n,10);assert.ok(s.rows[0].p95>=150&&s.rows[0].p95<=200,'p95='+s.rows[0].p95);
  const group=await post('/api/continuous/samples',{row:s.rows[0]});assert.equal(group.body.available,true,JSON.stringify(group.body));assert.equal(group.body.seen,10);
  evidence.window={row:s.rows[0],group:group.body};
 }finally{await stop();}
});

test('capture: rewind in Kafka, export the input and a batch percentile',async()=>{
 const service='look-'+Date.now(),env='debugger';
 await spans(service,env,[{ms:50,status:200},{ms:350,status:200},{ms:900,status:503,error:true}]);
 await sleep(1500);
 const start=await post('/api/stream/start',{source:'otlp',env,'service.name':service,where:'duration_ms > 100',seconds:2,max_rows:100,lookback_seconds:30});
 assert.equal(start.status,202,JSON.stringify(start.body));assert.equal(start.body.lookback_seconds,30);
 let done;for(let i=0;i<120;i++){done=await (await fetch(base+'/api/stream/'+start.body.id)).json();if(['completed','stopped','failed'].includes(done.phase))break;await sleep(500);}
 assert.equal(done.phase,'completed',JSON.stringify(done));assert.equal(done.captured,2,JSON.stringify(done.rows));assert.ok(done.rows.every(r=>r.duration_ms>100&&r.span_status));
 const exported=await (await fetch(base+'/api/capture/export?capture_id='+done.capture_id)).json();assert.equal(exported.count,2);assert.equal(exported.rows.length,2);assert.match(exported.filter,/duration_ms > 100/);
 const query=await post('/api/run',{capture_id:done.capture_id,sql:'SELECT ROUND(P95(duration_ms),1) AS p95, MAX(span_status) AS worst, COUNT(*) AS n FROM telemetry'});assert.equal(query.status,200,JSON.stringify(query.body));assert.equal(query.body.rows[0].n,2);assert.ok(query.body.rows[0].p95>=350&&query.body.rows[0].p95<=900);
 assert.equal((await fetch(base+'/api/capture/export?capture_id=unknown')).status,404);
 const synthetic=await post('/api/capture',{where:"status_code >= 500 AND attributes.method = 'GET'"});assert.equal(synthetic.status,200,JSON.stringify(synthetic.body));assert.equal(synthetic.body.matched,36);
 evidence.lookback={capture:done,exported:{count:exported.count,filter:exported.filter},query:query.body.rows};
});

test('records debugger evidence',async()=>{await mkdir('artifacts',{recursive:true});await writeFile('artifacts/debugger-result.json',JSON.stringify({at:new Date().toISOString(),base,evidence},null,2));assert.ok(Object.keys(evidence).length>=4);});
