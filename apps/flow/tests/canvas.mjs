// Canvas view against the real lab: capture with condition and lookback, batch run, node drag,
// board pan, drill-down, streaming start, window chart, live filter change, mobile, stop.
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdir,writeFile} from 'node:fs/promises';
const base=process.env.POC_URL||'http://127.0.0.1:18787',sleep=ms=>new Promise(r=>setTimeout(r,ms));
const chrome=process.env.CHROME||(existsSync('/Applications/Brave Browser.app/Contents/MacOS/Brave Browser')?'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser':'/usr/bin/chromium');
const browser=await puppeteer.launch({executablePath:chrome,headless:true,args:['--no-sandbox']});
const checks=[],errors=[],requests=[];await mkdir('artifacts',{recursive:true});
try{
  const page=await browser.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>requests.push(r.url()));
  await page.setViewport({width:1512,height:982});await page.goto(base+'/canvas',{waitUntil:'networkidle0'});await page.waitForSelector('#health-dot.ready');
  assert.equal(await page.$$eval('.node',n=>n.length),3);assert.equal(await page.$$eval('#edge-layer path.wire',p=>p.length),4);assert.equal(await page.evaluate(()=>/[·→—]/.test(document.body.innerText)),false);checks.push('Three boxes joined by connectors, no decorative characters');
  await page.$eval('#f-service',e=>{e.value='';e.dispatchEvent(new Event('input'));});await page.$eval('#f-where',e=>{e.value="status_code >= 500 OR severity = 'ERROR'";e.dispatchEvent(new Event('input'));});await page.select('#capture-lookback','30');await page.$eval('#capture-max-rows',e=>e.value='1000');
  await page.waitForFunction(()=>document.querySelector('#f-where-hint').textContent==='Valid condition',{timeout:10000});
  await page.click('#act-primary');await page.waitForFunction(()=>!document.querySelector('#act-run').disabled,{timeout:90000});
  assert.match(await page.$eval('#f-status',e=>e.textContent),/Capture complete|Capture stopped/);assert.ok((await page.$$('#feed .event .sig')).length>0);checks.push('Capture with condition and start from fills the input with cards per signal');
  await page.click('[data-preset="latency"]');await page.click('#act-run');await page.waitForFunction(()=>!document.querySelector('#act-run').disabled&&document.querySelector('#out tbody'),{timeout:90000});
  const labels=await page.$$eval('#edge-layer text',t=>t.map(e=>e.textContent));assert.equal(labels.length,2);assert.match(labels[0],/events/);assert.match(labels[1],/rows/);checks.push('Connectors labelled with kept events and produced rows');
  const head=await page.$('#node-out [data-drag]');const box=await head.boundingBox();const before=await page.$eval('#node-out',e=>e.style.top);await page.mouse.move(box.x+40,box.y+10);await page.mouse.down();await page.mouse.move(box.x-20,box.y+70,{steps:8});await page.mouse.up();
  assert.notEqual(await page.$eval('#node-out',e=>e.style.top),before);assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('flow-canvas-layout'))!==null),true);checks.push('Box dragged by its title, position saved');
  await page.mouse.move(700,900);await page.mouse.down();await page.mouse.move(760,860,{steps:5});await page.mouse.up();assert.match(await page.$eval('#world',e=>e.style.transform),/translate/);await page.click('#zoom-reset');checks.push('Board can be panned and fitted');
  await page.click('#out tbody tr');await page.waitForSelector('#dialog[open]');assert.match(await page.$eval('#dialog-title',e=>e.textContent),/before and after/);await page.click('#dialog-close');
  await page.screenshot({path:'artifacts/flow-canvas-capture.png'});
  await page.click('#mode-continuous');await page.waitForFunction(()=>document.querySelector('#f-status').textContent.length>0,{timeout:10000});await page.click('[data-preset="latency"]');await page.click('#act-primary');
  // A previous (stopped) session may still show its rows: wait for this session to be active and producing.
  await page.waitForFunction(()=>document.querySelector('#act-primary').disabled&&/running|replaying|starting/.test(document.querySelector('#f-status').textContent),{timeout:90000});await page.waitForFunction(()=>document.querySelector('#out tbody')&&document.querySelector('#out-badge').textContent!=='0 rows',{timeout:90000});assert.equal(await page.$eval('#act-primary',e=>e.disabled),true);assert.equal(await page.$eval('#act-stop',e=>e.classList.contains('is-active')),true);checks.push('Streaming started on the canvas with Stop highlighted');
  await page.click('#out tbody tr');await page.waitForSelector('#dialog[open]');await page.waitForFunction(()=>!/looking up/.test(document.querySelector('#dialog-content').textContent),{timeout:15000});assert.match(await page.$eval('#dialog-title',e=>e.textContent),/events in this group|source/);await page.click('#dialog-close');checks.push('Aggregated canvas row opens the events of its group');
  await page.click('[data-preset="window"]');await page.click('#act-run');await page.waitForFunction(()=>document.querySelector('#out-chart svg'),{timeout:90000});checks.push('10 s window draws bars in the output');
  await page.$eval('#f-where',e=>{e.value='duration_ms > 500';e.dispatchEvent(new Event('input'));});await page.waitForFunction(()=>document.querySelector('#f-where-hint').textContent==='Valid condition',{timeout:10000});await page.click('#act-filter');await page.waitForFunction(()=>/filter v2/.test(document.querySelector('#f-status').textContent),{timeout:30000});checks.push('Live filter with condition applied in the same job');
  await page.screenshot({path:'artifacts/flow-canvas-stream.png'});
  await page.setViewport({width:390,height:844});await sleep(400);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.equal(await page.$eval('#world',e=>e.style.transform),'');assert.ok(await page.$eval('#node-filter',e=>e.getBoundingClientRect().width>=340));await page.setViewport({width:1512,height:982});await sleep(400);checks.push('Canvas stacks at scale 1 with no horizontal overflow on mobile');
  await page.click('#act-stop');await page.waitForFunction(()=>/session stopped/.test(document.querySelector('#f-status').textContent),{timeout:30000});
  assert.deepEqual(errors,[]);assert.ok(requests.every(u=>u.startsWith(base)||u.startsWith('data:')));checks.push('No JavaScript exceptions or external dependencies');
  await writeFile('artifacts/canvas-results.json',JSON.stringify({at:new Date().toISOString(),checks,errors},null,2));console.log(checks.join('\n'));
}finally{await browser.close();await fetch(base+'/api/continuous/stop',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).catch(()=>{});}
