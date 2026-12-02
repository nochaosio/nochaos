import test from 'node:test';
import assert from 'node:assert/strict';
const base=process.env.POC_URL||'http://127.0.0.1:18787',sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function post(path,n){const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(n)});assert.ok(r.ok,await r.clone().text());return r.json();}
test('a 10 second Flink window closes on the watermark and aggregates controlled events',async()=>{
 const service='window-'+Date.now(),time=Math.floor(Date.now()/10000)*10000+10000;
 await post('/api/continuous/start',{env:'window','service.name':service,sql:"SELECT window_start, window_end, COUNT(*) AS n FROM TABLE(TUMBLE(TABLE telemetry, DESCRIPTOR(event_ts), INTERVAL '10' SECOND)) GROUP BY window_start, window_end"});
 try{
  await post('/v1/logs',{resourceLogs:[{resource:{attributes:[{key:'service.name',value:{stringValue:service}},{key:'deployment.environment.name',value:{stringValue:'window'}}]},scopeLogs:[{logRecords:[...Array.from({length:10},(_,i)=>({timeUnixNano:String(BigInt(time+i)*1000000n),body:{stringValue:'window'}}))]}]}]});
  // Advance every Kafka partition with events outside the filter. This tests source
  // watermarks without depending on wall-clock progress or generator scheduling.
  const admissionDeadline=performance.now()+30000;while((await(await fetch(base+'/api/continuous')).json()).matched!==10){assert.ok(performance.now()<admissionDeadline);await sleep(100);}
  await post('/v1/logs',{resourceLogs:[{resource:{attributes:[{key:'service.name',value:{stringValue:service+'-clock'}},{key:'deployment.environment.name',value:{stringValue:'window'}}]},scopeLogs:[{logRecords:Array.from({length:500},()=>({timeUnixNano:String(BigInt(time+30000)*1000000n),body:{stringValue:'advance-watermark'}}))}]}]});
  let s;const end=performance.now()+30000;while(performance.now()<end){s=await(await fetch(base+'/api/continuous')).json();assert.notEqual(s.phase,'failed',s.error);if(s.rows.length)break;await sleep(250);}assert.equal(s.rows.length,1,JSON.stringify(s));assert.equal(s.rows[0].n,10);
 }finally{await post('/api/continuous/stop',{});for(let i=0;i<100;i++){if((await(await fetch(base+'/api/continuous')).json()).phase==='stopped')break;await sleep(100);}}
});
