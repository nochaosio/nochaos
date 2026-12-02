import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,writeFile} from 'node:fs/promises';
const exec=promisify(execFile),base=process.env.POC_URL||'http://127.0.0.1:18787',sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function post(path,n){const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(n)});assert.ok(r.ok,await r.clone().text());return r.json();}
async function wait(check){let last;const end=Date.now()+90000;while(Date.now()<end){try{const r=await fetch(base+'/api/continuous');if(r.ok){last=await r.json();if(last.phase==='failed')throw new Error(last.error);if(check(last))return last;}}catch{}await sleep(500);}throw new Error('Timeout recovery: '+JSON.stringify(last));}
function payload(service,count){return {resourceLogs:[{resource:{attributes:[{key:'service.name',value:{stringValue:service}},{key:'deployment.environment.name',value:{stringValue:'recovery'}}]},scopeLogs:[{logRecords:Array.from({length:count},()=>({timeUnixNano:String(BigInt(Date.now())*1000000n),body:{stringValue:'replay-test'}}))}]}]};}
test('a real backend restart recovers the session and rebuilds the aggregate without duplicates',async()=>{
 const service='recovery-'+Date.now();
 const start=await post('/api/continuous/start',{env:'recovery','service.name':service,sql:'SELECT service, COUNT(*) AS n FROM telemetry GROUP BY service'});
 try{
  await post('/v1/logs',payload(service,25));const before=await wait(s=>s.rows?.[0]?.n===25);
  await exec('docker',['compose','restart','engine'],{cwd:new URL('..',import.meta.url),timeout:60000});
  const after=await wait(s=>s.id===start.id&&s.job_id!==before.job_id&&s.rows?.[0]?.n===25);
  assert.equal(after.start_offset,before.start_offset);assert.equal(after.version,before.version);assert.deepEqual(after.rows,before.rows);
  await post('/v1/logs',payload(service,5));const continued=await wait(s=>s.rows?.[0]?.n===30);assert.equal(continued.rows.length,1);
  await mkdir('artifacts',{recursive:true});await writeFile('artifacts/recovery-result.json',JSON.stringify({before,after,continued},null,2));
 }finally{await post('/api/continuous/stop',{});await wait(s=>s.phase==='stopped');}
});
