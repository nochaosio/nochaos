import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
const base=process.env.POC_URL||'http://127.0.0.1:18787',sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function post(path,n){const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(n)});assert.ok(r.ok,await r.clone().text());return r.json();}
test('burst of 5000 events: complete aggregate with a limited visual output',async()=>{
 const service='burst-'+Date.now(),total=5000;
 await post('/api/continuous/start',{env:'burst','service.name':service,sql:'SELECT service, COUNT(*) AS n FROM telemetry GROUP BY service'});
 const started=Date.now();
 try{
  for(let batch=0;batch<50;batch++)await post('/v1/logs',{resourceLogs:[{resource:{attributes:[{key:'service.name',value:{stringValue:service}},{key:'deployment.environment.name',value:{stringValue:'burst'}}]},scopeLogs:[{logRecords:Array.from({length:100},()=>({timeUnixNano:String(BigInt(Date.now())*1000000n),body:{stringValue:'burst'}}))}]}]});
  const ingested=Date.now();let result;while(Date.now()-started<90000){result=await(await fetch(base+'/api/continuous')).json();assert.notEqual(result.phase,'failed',result.error);if(result.rows?.[0]?.n===total)break;await sleep(250);}
  assert.equal(result.rows[0]?.n,total);assert.equal(result.rows.length,1);assert.ok(result.input.length<=30);assert.ok(result.rows.length<=200);
  await mkdir('artifacts',{recursive:true});await writeFile('artifacts/throughput-result.json',JSON.stringify({total,ingestion_ms:ingested-started,end_to_end_ms:Date.now()-started,result},null,2));
 }finally{await post('/api/continuous/stop',{});for(let i=0;i<100;i++){if((await(await fetch(base+'/api/continuous')).json()).phase==='stopped')break;await sleep(100);}}
});
