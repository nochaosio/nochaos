import test from 'node:test';
import assert from 'node:assert/strict';
const base=process.env.POC_URL||'http://127.0.0.1:18787',sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function post(path,n){const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(n)});return {status:r.status,body:await r.json()};}
async function state(){return(await fetch(base+'/api/continuous')).json();}
async function until(check){let last;const end=Date.now()+45000;while(Date.now()<end){last=await state();assert.notEqual(last.phase,'failed',JSON.stringify(last));if(check(last))return last;await sleep(200);}throw new Error(JSON.stringify(last));}
async function send(service,count){const r=await post('/v1/logs',{resourceLogs:[{resource:{attributes:[{key:'service.name',value:{stringValue:service}},{key:'deployment.environment.name',value:{stringValue:'scaling'}}]},scopeLogs:[{logRecords:Array.from({length:count},()=>({timeUnixNano:String(BigInt(Date.now())*1000000n),body:{stringValue:'scaling-test'}}))}]}]});assert.equal(r.status,200,JSON.stringify(r));}
async function start(service,budget={},sql='SELECT COUNT(*) AS n FROM telemetry'){const r=await post('/api/continuous/start',{env:'scaling','service.name':service,sql,budget});assert.equal(r.status,202,JSON.stringify(r));return r.body;}
async function stop(){await post('/api/continuous/stop',{});await until(s=>s.phase==='stopped');}
test('separate API, six partitions and a parallel aggregate without losing events',async()=>{
 const health=await(await fetch(base+'/api/health')).json();assert.equal(health.role,'api');assert.equal(health.partitions,6);
 const service='partitions-'+Date.now();await start(service,{},'SELECT source_partition, COUNT(*) AS n FROM telemetry GROUP BY source_partition');
 try{await send(service,600);const s=await until(s=>s.rows.reduce((n,r)=>n+r.n,0)===600);assert.equal(s.partitions,6);assert.equal(s.parallelism,3);assert.equal(s.rows.length,6);assert.equal(Object.keys(s.start_offsets).length,6);assert.equal(s.matched,600);assert.ok(s.input.length<=30);}finally{await stop();}
});
test('the match limit is global, with an explicit stop',async()=>{
 const service='budget-'+Date.now();await start(service,{max_matched:25});
 try{await send(service,200);const s=await until(s=>s.phase==='limited');assert.equal(s.limit_reason,'max_matched');assert.equal(s.matched,25);assert.equal(s.result_complete,false);assert.ok(s.rows.every(r=>r.n<=25));}finally{await stop();}
});
test('a selective filter also respects the bytes-read budget',async()=>{
 const service='bytes-'+Date.now();await start(service,{max_bytes:1024});
 try{await send(service+'-unmatched',30);const s=await until(s=>s.phase==='limited');assert.equal(s.limit_reason,'max_bytes');assert.ok(s.processed_bytes<=1024);assert.equal(s.matched,0);}finally{await stop();}
});
test('an expensive replay is rejected without interrupting the active version',async()=>{
 const service='replay-budget-'+Date.now();await start(service,{max_replay_events:10});
 try{await send(service,100);const s=await until(s=>s.rows[0]?.n===100);const rejected=await post('/api/continuous/sql',{sql:'SELECT service, COUNT(*) AS n FROM telemetry GROUP BY service'});assert.equal(rejected.status,400);assert.match(rejected.body.error,/replay/);assert.equal((await state()).job_id,s.job_id);assert.equal((await state()).version,1);await send(service,10);await until(s=>s.rows[0]?.n===110);}finally{await stop();}
});
test('invalid budgets do not start jobs',async()=>{
 for(const budget of [{max_matched:0},{max_scanned:1.5},{max_bytes:8589934593},{seconds:3601}])assert.equal((await post('/api/continuous/start',{env:'prod',sql:'SELECT * FROM telemetry',budget})).status,400);
});

test('the read limit ignores the filter and the duration ends a session without matches',async()=>{
 const service='scan-budget-'+Date.now();await start(service,{max_scanned:25});
 try{await send(service+'-unmatched',100);const s=await until(s=>s.phase==='limited');assert.equal(s.limit_reason,'max_scanned');assert.equal(s.scanned,25);assert.equal(s.matched,0);}finally{await stop();}
 await start(service,{seconds:1});
 try{const s=await until(s=>s.phase==='limited');assert.equal(s.limit_reason,'seconds');assert.equal(s.matched,0);}finally{await stop();}
});
