import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,writeFile} from 'node:fs/promises';
const exec=promisify(execFile),base=process.env.POC_URL||'http://127.0.0.1:18787',sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function post(path,n){const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(n)});assert.ok(r.ok,await r.clone().text());return r.json();}
async function wait(check){let last;const end=Date.now()+90000;while(Date.now()<end){try{const r=await fetch(base+'/api/continuous');if(r.ok){last=await r.json();if(check(last))return last;}}catch{}await sleep(500);}throw new Error(JSON.stringify(last));}
function payload(service,count){return {resourceLogs:[{resource:{attributes:[{key:'service.name',value:{stringValue:service}},{key:'deployment.environment.name',value:{stringValue:'isolation'}}]},scopeLogs:[{logRecords:Array.from({length:count},()=>({timeUnixNano:String(BigInt(Date.now())*1000000n),body:{stringValue:'isolation-test'}}))}]}]};}
const compose=(...args)=>exec('docker',['compose',...args],{cwd:new URL('..',import.meta.url),timeout:60000});
test('stopping the engine keeps ingestion; recovery drains the backlog; restarting the API keeps the job',async()=>{
 const service='isolation-'+Date.now();await post('/api/continuous/start',{env:'isolation','service.name':service,sql:'SELECT COUNT(*) AS n FROM telemetry'});let engineStopped=false;
 try{
  await post('/v1/logs',payload(service,25));const before=await wait(s=>s.rows[0]?.n===25);
  await compose('stop','engine');engineStopped=true;
  assert.equal((await fetch(base+'/docs')).status,200);assert.equal((await fetch(base+'/api/continuous')).status,503);
  await post('/v1/logs',payload(service,50));
  await compose('start','engine');engineStopped=false;
  const restored=await wait(s=>s.rows[0]?.n===75);assert.equal(restored.id,before.id);assert.deepEqual(restored.start_offsets,before.start_offsets);assert.notEqual(restored.job_id,before.job_id);
  await compose('restart','lab');const apiRestarted=await wait(s=>s.rows[0]?.n===75);assert.equal(apiRestarted.job_id,restored.job_id);
  await post('/v1/logs',payload(service,5));const continued=await wait(s=>s.rows[0]?.n===80);
  await mkdir('artifacts',{recursive:true});await writeFile('artifacts/isolation-result.json',JSON.stringify({before,restored,apiRestarted,continued},null,2));
 }finally{if(engineStopped)await compose('start','engine');await wait(s=>s.id);await post('/api/continuous/stop',{});await wait(s=>s.phase==='stopped');}
});
