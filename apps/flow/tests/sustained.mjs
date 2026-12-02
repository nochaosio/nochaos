// Bounded load generator: no unbounded pending queue and no automatic retry of accepted OTLP.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile),base=process.env.POC_URL||'http://127.0.0.1:18787';
const target=Number(process.env.TARGET_RATE||300000),seconds=Number(process.env.LOAD_SECONDS||15),concurrency=Number(process.env.LOAD_CONCURRENCY||16),batch=500;
assert.ok(target>=1000&&target<=300000&&seconds>=5&&seconds<=30&&concurrency>=1&&concurrency<=24);
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),service='sustained-'+Date.now(),latencies=[],samples=[],monitorErrors=[];
let accepted=0,rejected=0,submitted=0,finish=false,maximumPending=0;
async function post(path,n){const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(n)});const t=await r.text();if(!r.ok)throw new Error(`${r.status}: ${t.slice(0,300)}`);return JSON.parse(t);}
async function state(){const r=await fetch(base+'/api/continuous');if(!r.ok)throw new Error('status '+r.status);return r.json();}
const startedSession=await post('/api/continuous/start',{env:'sustained','service.name':service,sql:'SELECT service, COUNT(*) AS n FROM telemetry GROUP BY service',budget:{max_matched:10000000,max_scanned:100000000,max_bytes:8589934592,seconds:300,max_replay_events:1000000}});
const readyDeadline=Date.now()+60000;while(!(await state()).job_id){if(Date.now()>readyDeadline)throw new Error('Job did not start');await sleep(100);}
const monitor=(async()=>{while(!finish){try{const start=Date.now(),s=await state();samples.push({at:Date.now(),status_latency_ms:Date.now()-start,phase:s.phase,admitted:s.matched,output:s.rows.reduce((sum,r)=>sum+r.n,0),scanned:s.scanned,preview_rows:s.rows.length,preview_input:s.input.length,accepted});}catch(e){monitorErrors.push(String(e));}await sleep(1000);}})();
const begin=Date.now(),end=begin+seconds*1000,pending=new Set();let last;
function payload(from){const ns=BigInt(Date.now())*1000000n;return {resourceLogs:[{resource:{attributes:[{key:'service.name',value:{stringValue:service}},{key:'deployment.environment.name',value:{stringValue:'sustained'}}]},scopeLogs:[{logRecords:Array.from({length:batch},(_,i)=>({timeUnixNano:String(ns+BigInt(i)),body:{stringValue:`event-${from+i}`}}))}]}]};}
async function exportBatch(from){const start=Date.now();try{await post('/v1/logs',payload(from));accepted+=batch;}catch(e){rejected+=batch;monitorErrors.push(String(e));}latencies.push(Date.now()-start);}
try{
 while(Date.now()<end){
  const allowance=Math.floor((Date.now()-begin)*target/1000);
  while(submitted+batch<=allowance&&pending.size<concurrency){const from=submitted;submitted+=batch;const p=exportBatch(from).finally(()=>pending.delete(p));pending.add(p);maximumPending=Math.max(maximumPending,pending.size);}
  if(pending.size>=concurrency)await Promise.race(pending);else await sleep(1);
 }
 await Promise.all(pending);const ingressFinished=Date.now(),drainDeadline=Date.now()+180000;
 while(Date.now()<drainDeadline){last=await state();assert.ok(!['failed','limited'].includes(last.phase),JSON.stringify(last));if(last.rows.reduce((sum,r)=>sum+r.n,0)===accepted)break;await sleep(250);}
 const finished=Date.now();assert.equal(rejected,0,JSON.stringify(monitorErrors));assert.equal(last.rows.reduce((sum,r)=>sum+r.n,0),accepted);assert.equal(last.matched,accepted);assert.ok(last.input.length<=30&&last.rows.length<=200);
 const ordered=[...latencies].sort((a,b)=>a-b),percentile=p=>ordered[Math.min(ordered.length-1,Math.floor(ordered.length*p))];
 let resources;try{resources=(await exec('docker',['stats','--no-stream','--format','{{json .}}','nochaos-flow-lab-lab-1','nochaos-flow-lab-engine-1','nochaos-flow-lab-kafka-1'])).stdout.trim().split('\n').map(JSON.parse);}catch(e){resources=[{error:String(e)}];}
 const result={at:new Date().toISOString(),target_events_per_second:target,requested_seconds:seconds,submitted,accepted,rejected,ingestion_ms:ingressFinished-begin,actual_ingestion_events_per_second:Math.round(accepted*1000/(ingressFinished-begin)),observed_processing_events_per_second:Math.round(accepted*1000/(finished-begin)),drain_ms:finished-ingressFinished,export_latency_p50_ms:percentile(.5),export_latency_p95_ms:percentile(.95),export_latency_p99_ms:percentile(.99),maximumPending,partitions:last.partitions,parallelism:last.parallelism,matched:last.matched,rows:last.rows,resources,samples,monitorErrors};
 result.target_achieved=result.actual_ingestion_events_per_second>=target&&result.observed_processing_events_per_second>=target;
 await mkdir('artifacts',{recursive:true});await writeFile('artifacts/sustained-result.json',JSON.stringify(result,null,2));console.log(JSON.stringify({...result,samples:result.samples.length,resources:result.resources.map(r=>({name:r.Name,memory:r.MemUsage,cpu:r.CPUPerc}))},null,2));
}finally{finish=true;await monitor;await post('/api/continuous/stop',{});for(let i=0;i<200;i++){if((await state()).phase==='stopped')break;await sleep(100);}}
