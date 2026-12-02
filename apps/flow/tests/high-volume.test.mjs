import test, {after} from 'node:test';
import puppeteer from 'puppeteer-core';
import {existsSync} from 'node:fs';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile),base=process.env.POC_URL||'http://127.0.0.1:18787',sleep=ms=>new Promise(r=>setTimeout(r,ms));
const total=Number(process.env.LOAD_EVENTS||100000),batchSize=500;
const samples=[];
async function post(path,n){const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(n)});const text=await r.text();assert.ok(r.ok,`${r.status}: ${text}`);return JSON.parse(text);}
async function capture(id){return(await fetch(base+'/api/stream/'+id)).json();}
async function current(){return(await fetch(base+'/api/continuous')).json();}
async function until(get,check,timeout=180000){const end=Date.now()+timeout;let s;while(Date.now()<end){s=await get();assert.notEqual(s.phase,'failed',JSON.stringify(s));if(check(s))return s;await sleep(300);}throw new Error('Timeout: '+JSON.stringify(s));}
async function load(service,count,onProgress=async()=>{}){
 let sent=0,completed=0;const start=Date.now();
 const worker=async()=>{for(;;){const from=sent;sent+=batchSize;if(from>=count)return;const size=Math.min(batchSize,count-from),now=BigInt(Date.now())*1000000n;
  await post('/v1/logs',{resourceLogs:[{resource:{attributes:[{key:'service.name',value:{stringValue:service}},{key:'deployment.environment.name',value:{stringValue:'load'}}]},scopeLogs:[{logRecords:Array.from({length:size},(_,i)=>({timeUnixNano:String(now+BigInt(i)),body:{stringValue:`load-${from+i}`}}))}]}]});completed+=size;await onProgress(completed);
 }};
 await Promise.all(Array.from({length:4},worker));return {events:count,ingestion_ms:Date.now()-start,ingestion_events_per_second:Math.round(count*1000/(Date.now()-start))};
}
async function memory(label){try{const r=await exec('docker',['stats','--no-stream','--format','{{json .}}','nochaos-flow-lab-lab-1','nochaos-flow-lab-engine-1','nochaos-flow-lab-kafka-1']);samples.push({label,at:new Date().toISOString(),containers:r.stdout.trim().split('\n').map(JSON.parse)});}catch(e){samples.push({label,error:e.message});}}
const chrome=process.env.CHROME||(existsSync('/Applications/Brave Browser.app/Contents/MacOS/Brave Browser')?'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser':'/usr/bin/chromium');
const browser=await puppeteer.launch({executablePath:chrome,headless:true,args:['--no-sandbox']});
after(()=>browser.close());const page=await browser.newPage();const browserErrors=[];page.on('pageerror',e=>browserErrors.push(e.message));await page.setViewport({width:1512,height:982});await page.goto(base,{waitUntil:'networkidle0'});
await page.evaluate(()=>{window.loadTiming={frames:0,maxGap:0};let last=performance.now();function frame(t){window.loadTiming.frames++;window.loadTiming.maxGap=Math.max(window.loadTiming.maxGap,t-last);last=t;requestAnimationFrame(frame);}requestAnimationFrame(frame);});
const evidence={at:new Date().toISOString(),total_per_mode:total,samples};
test('high volume: a broad capture stops at 10,000, byte budget and a reproducible query',async()=>{
 const service='load-capture-'+Date.now();
 await page.$eval('#capture-env',e=>e.value='load');await page.$eval('#capture-service',(e,v)=>e.value=v,service);await page.$eval('#capture-max-rows',e=>e.value='10000');await page.select('#capture-max-bytes','8388608');await page.select('#stream-seconds','60');
 const response=page.waitForResponse(r=>r.url().endsWith('/api/stream/start'));await page.click('#capture-button');const start=await(await response).json();
 await until(()=>capture(start.id),s=>s.phase==='capturing');await memory('capture-before');
 const launched=Date.now();const ingestion=await load(service,total);const done=await until(()=>capture(start.id),s=>s.phase==='completed');
 assert.equal(done.captured,10000);assert.equal(done.reason,'max_rows');assert.ok(done.retained_bytes<=8388608);assert.equal(new Set(done.rows.map(r=>r.event_id)).size,10000);
 const query=await post('/api/run',{capture_id:done.capture_id,sql:'SELECT COUNT(*) AS n, COUNT(DISTINCT event_id) AS unique_events FROM telemetry'});assert.deepEqual(query.rows,[{n:10000,unique_events:10000}]);
 await page.waitForFunction(()=>document.querySelector('#input-count').textContent==='10000',{timeout:30000});assert.equal(await page.$$eval('#input-list .event',e=>e.length),64);await mkdir('artifacts',{recursive:true});await page.screenshot({path:'artifacts/flow-load-capture.png',fullPage:true});
 const again=await post('/api/run',{capture_id:done.capture_id,sql:'SELECT COUNT(*) AS n, COUNT(DISTINCT event_id) AS unique_events FROM telemetry'});assert.deepEqual(again.rows,query.rows);
 await memory('capture-after');evidence.capture={...ingestion,completion_ms:Date.now()-launched,captured:done.captured,retained_bytes:done.retained_bytes,reason:done.reason,query:query.rows};
 const limited=await post('/api/stream/start',{source:'otlp',env:'load','service.name':service,seconds:30,max_rows:10000,max_bytes:4096});await until(()=>capture(limited.id),s=>s.phase==='capturing');await load(service,1000);const bytes=await until(()=>capture(limited.id),s=>s.phase==='completed');assert.equal(bytes.reason,'max_bytes');assert.ok(bytes.retained_bytes<=4096);assert.ok(bytes.captured>0&&bytes.captured<10000);evidence.byte_budget={captured:bytes.captured,bytes:bytes.retained_bytes,reason:bytes.reason};
});
test('high volume: streaming counts 100k with filter and SQL updated during the load',async()=>{
 const service='load-stream-'+Date.now();
 await post('/api/continuous/start',{env:'load','service.name':service,sql:'SELECT service, COUNT(*) AS n FROM telemetry GROUP BY service'});
 await page.click('#mode-continuous');
 const initial=await until(current,s=>s.job_id);let filterChanged=false,sqlChanged=false,filterJob;
 const started=Date.now();
 try{
  const ingestion=await load(service,total,async sent=>{
   if(sent>=10000&&!filterChanged){filterChanged=true;filterJob=(await current()).job_id;await post('/api/continuous/filter',{env:'load','service.name':service});assert.equal((await current()).job_id,filterJob);}
   if(sent>=25000&&!sqlChanged){sqlChanged=true;await post('/api/continuous/sql',{sql:'SELECT service, filter_version, COUNT(*) AS n FROM telemetry GROUP BY service, filter_version'});}
  });
  const done=await until(current,s=>s.version===2&&s.rows.reduce((n,r)=>n+r.n,0)===total);assert.notEqual(done.job_id,initial.job_id);assert.ok(done.rows.length<=2);assert.ok(done.input.length<=30);assert.equal(done.matched,total);assert.equal(done.preview_evictions,0);
  await page.waitForFunction(()=>document.querySelector('#continuous-version').textContent==='v2',{timeout:30000});assert.ok(await page.$$eval('#continuous-input .event',e=>e.length)<=30);assert.ok(await page.$$eval('#continuous-output tbody tr',e=>e.length)<=200);assert.deepEqual(browserErrors,[]);evidence.browser=await page.evaluate(()=>window.loadTiming);await page.screenshot({path:'artifacts/flow-load-streaming.png',fullPage:true});
  await memory('stream-after');evidence.streaming={...ingestion,end_to_end_ms:Date.now()-started,version:done.version,filter_version:done.filter_version,matched:done.matched,rows:done.rows,visual_input:done.input.length,visual_output:done.rows.length,start_offset:done.start_offset,processed_offset:done.processed_offset};
 }finally{await post('/api/continuous/stop',{});await until(current,s=>s.phase==='stopped');await mkdir('artifacts',{recursive:true});await writeFile('artifacts/high-volume-result.json',JSON.stringify(evidence,null,2));}
});
