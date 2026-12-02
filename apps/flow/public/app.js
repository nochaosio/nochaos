import { wordmarkRuns } from './wordmark.js';
import { esc,fmt,$,schema,whereHelp,isDev,eventCard,table,attachEditor,insertAtCursor,remember,historyDialog,readHash,clipboard,schemaDialog,attributesDialog,keysFrom,jsonValue,whereValidator,timeLabel,friendlyError,UNAVAILABLE } from './ui.js';
// Served behind a path prefix (the nochaos portal proxies /flow-lab/): every absolute
// request is resolved against this module's own location.
const BASE=new URL('./',import.meta.url).pathname;
const fetch=(input,init)=>globalThis.fetch(typeof input==='string'&&input.startsWith('/')?BASE+input.slice(1):input,init);

const {runs,width,height}=wordmarkRuns('nochaos');
document.querySelector('.wordmark').innerHTML=`<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="nochaos">${runs.map(r=>`<rect x="${r.x}" y="${r.y}" width="${r.w}" height="1"/>`).join('')}</svg><span>/</span><strong>flow</strong>`;
const dev=isDev();document.body.classList.toggle('dev',dev);
const presets = {
  enrich: `SELECT\n  event_id, service, signal,\n  ROUND(duration_ms / 1000, 3) AS duration_s,\n  CASE\n    WHEN status_code >= 500 OR span_status = 'ERROR' OR severity IN ('ERROR', 'FATAL') THEN 'error'\n    WHEN duration_ms > 300 THEN 'slow'\n    ELSE 'healthy'\n  END AS health,\n  trace_id\nFROM telemetry`,
  filter: `SELECT\n  event_id, service, signal,\n  duration_ms, status_code, severity, body\nFROM telemetry\nWHERE status_code >= 500\n   OR severity IN ('ERROR', 'FATAL')\n   OR duration_ms > 300`,
  aggregate: `SELECT\n  service, signal,\n  COUNT(*) AS events,\n  ROUND(AVG(duration_ms), 1) AS avg_ms,\n  SUM(CASE WHEN status_code >= 500 OR span_status = 'ERROR'\n      THEN 1 ELSE 0 END) AS errors\nFROM telemetry\nGROUP BY service, signal`,
  latency: `SELECT\n  service,\n  COUNT(*) AS spans,\n  ROUND(P50(duration_ms), 1) AS p50_ms,\n  ROUND(P95(duration_ms), 1) AS p95_ms,\n  ROUND(P99(duration_ms), 1) AS p99_ms,\n  ROUND(MAX(duration_ms), 1) AS max_ms\nFROM telemetry\nWHERE signal = 'span'\nGROUP BY service`,
  trace: `SELECT\n  trace_id,\n  COUNT(*) AS events,\n  SUM(CASE WHEN signal = 'span' THEN 1 ELSE 0 END) AS spans,\n  SUM(CASE WHEN signal = 'log' THEN 1 ELSE 0 END) AS logs,\n  MAX(CASE WHEN span_status = 'ERROR' OR severity = 'ERROR' THEN 1 ELSE 0 END) AS has_error,\n  ROUND(MAX(duration_ms), 1) AS max_ms\nFROM telemetry\nWHERE trace_id IS NOT NULL\nGROUP BY trace_id\nORDER BY has_error DESC, max_ms DESC`,
  errors: `SELECT\n  event_time, signal, service, trace_id,\n  COALESCE(severity, span_status) AS level,\n  COALESCE(body, metric) AS what,\n  duration_ms, status_code\nFROM telemetry\nWHERE span_status = 'ERROR' OR severity IN ('ERROR', 'FATAL') OR status_code >= 500\nORDER BY event_time DESC`,
  json: `SELECT\n  event_id,\n  UPPER(service) AS service_name,\n  JSON_VALUE(attributes, '$.http.request.method') AS http_method,\n  JSON_VALUE(attributes, '$.http.route') AS route,\n  duration_ms\nFROM telemetry`
};
const state = {rows:[],lastInput:[],result:null,view:'table',feeding:false,custom:false,busy:false,auto:false,batch:0,edited:false,timer:null,previous:null};
let serial=0;
function sample(){
  const services=['checkout-api','payments','inventory','api-gateway'];
  const service=services[Math.floor(Math.random()*services.length)];
  const bad=Math.random()<.22;const duration=bad?350+Math.random()*600:20+Math.random()*450;
  return {event_id:`evt-${String(++serial).padStart(5,'0')}`,event_time:new Date().toISOString(),service,signal:'span',metric:'http.request',value:1,duration_ms:Math.round(duration),status_code:bad?503:200,span_status:bad?'ERROR':'OK',environment:'local',attributes:{method:['GET','POST'][serial%2],route:service==='payments'?'/v1/payments':'/v1/orders',region:'sa-east-1'}};
}
function generate(){state.rows=Array.from({length:12},sample);state.custom=false;renderInput();}
function renderInput(){
  const otlp=$('#capture-mode').value==='otlp'&&!state.custom&&!state.captureId;
  $('#input-count').textContent=state.rows.length;
  $('#input-list').innerHTML=state.rows.slice(0,64).map((r,i)=>eventCard(r,`data-event="${i}"`)).join('');
  $('#input-caption').textContent=state.captureId?`Snapshot / ${state.rows.length} events / up to 64 shown`:state.custom?'Normalized JSON':otlp?'No capture yet':state.busy?'Capturing…':'Sample JSON';
  if(!state.rows.length)$('#input-list').innerHTML=`<div class="empty">${state.busy?'Waiting for events that match the filter.':'No events yet. Press Capture events to grab a slice of the stream.'}</div>`;
  if(!state.result&&!state.busy)$('#output').innerHTML=`<div class="empty"><h3>${state.captureId?'Captured. Press Run query to see the output.':'Capture a slice of the stream, then run SQL on it.'}</h3></div>`;
  $('#run').title=state.captureId?'Run the SQL on the captured events (Ctrl+Enter)':'Capture events first';
  $('#feed-toggle').innerHTML=state.feeding?'Pause input':'Resume simulation';
  $('#feed-label').innerHTML=`${state.feeding?'<i></i>':''} ${state.captureId?'SNAPSHOT':state.custom?'JSON':otlp?'OTLP':state.feeding?'SIMULATED':'READY'}`;
  $('#export-input').disabled=!state.captureId;
}
const editor=attachEditor($('#sql'),$('#highlight'),$('#line-numbers'));
function highlight(){editor.refresh();}
function markEdited(){state.edited=true;if(state.result){$('#output-caption').textContent='Query changed. Run it again to update';$('#output-caption').classList.add('stale');}}
function setPreset(name){$('#sql').value=presets[name];document.querySelectorAll('.preset').forEach(b=>b.classList.toggle('active',b.dataset.preset===name));highlight();markEdited();saveSQL();}
function saveSQL(){try{localStorage.setItem('flow-sql',$('#sql').value);}catch{}syncHash();}
function showDialog(title,html){$('#dialog-title').textContent=title;$('#dialog-content').innerHTML=html;if(!$('#dialog').open)$('#dialog').showModal();}
function inspect(record,title='Input event'){showDialog(title,`<pre>${esc(JSON.stringify(record,null,2))}</pre>`);}
const created=k=>!(k in schema);
function renderOutput(){
  if(!state.result)return;
  const {rows,columns}=state.result;
  if(!rows.length){$('#output').innerHTML='<div class="empty"><h3>No rows. The query ran, but nothing matched.</h3></div>';return;}
  if(state.view==='json'){$('#output').innerHTML=`<pre>${esc(JSON.stringify(rows,null,2))}</pre>`;return;}
  $('#output').innerHTML=table(columns,rows,{derived:created,previous:state.previous,rowAttr:(row,i)=>`data-output="${i}" tabindex="0" aria-label="Inspect output row ${i+1}"`});
  // Enriched columns that changed against the same event_id are marked, as before.
  if(columns.includes('event_id'))for(const tr of $('#output').querySelectorAll('tbody tr')){const row=rows[+tr.dataset.output];const original=state.lastInput.find(r=>r.event_id===row.event_id);if(!original)continue;[...tr.children].forEach((td,i)=>{const k=columns[i];if(!created(k)&&k in original&&String(original[k])!==String(row[k]))td.classList.add('changed');});}
}
async function run(){
  if(state.busy || !state.captureId)return;
  clearTimeout(state.timer);state.busy=true;state.lastInput=structuredClone(state.rows);state.batch++;const batch=state.batch;const sql=$('#sql').value;state.edited=false;
  $('#batch-summary').hidden=true;document.body.classList.add('processing');$('#run').disabled=true;$('#run').innerHTML='Running…';$('#error').hidden=true;
  renderInput();
  try {
    const result=await streamRequest('/api/run',{sql,capture_id:state.captureId});
    state.previous=state.result&&state.result.columns.join()===result.columns.join()?new Map(state.result.rows.map(r=>[JSON.stringify(result.columns.filter(c=>typeof r[c]!=='number').map(c=>r[c])),r])):null;
    state.result=result;$('#error').hidden=true;renderOutput();remember('capture',sql);
    $('#output-count').textContent=result.output_count;$('#output-caption').textContent=`Run #${batch} / ${result.output_count} row(s)${result.truncated?' / first 200 shown':''}`;$('#output-caption').classList.remove('stale');
    if($('#sql').value!==sql)markEdited();
    $('#metric-input').textContent=result.input_count;$('#metric-output').textContent=result.output_count;$('#metric-time').textContent=`${(result.elapsed_ms/1000).toFixed(2)} s`;
    $('#batch-summary').hidden=false;$('#plan-button').disabled=false;$('#download').disabled=false;
  } catch(error){
    $('#error').textContent=error.message;$('#error').hidden=false;
    if(state.result){$('#output-caption').textContent='Previous result / the last run failed';$('#output-caption').classList.add('stale');}
    state.auto=false;$('#auto-run').checked=false;
  } finally {
    state.busy=false;document.body.classList.remove('processing');$('#run').disabled=false;$('#run').innerHTML='Run query';renderInput();
    if(state.auto)state.timer=setTimeout(run,5000);
  }
}
$('#sql').addEventListener('input',()=>{markEdited();document.querySelectorAll('.preset').forEach(b=>b.classList.remove('active'));saveSQL();});
document.addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&e.key==='Enter'&&!$('#dialog').open&&!$('#capture-workspace').hidden){e.preventDefault();run();}});
$('.presets').addEventListener('click',e=>{const b=e.target.closest('[data-preset]');if(b)setPreset(b.dataset.preset);});
$('#run').onclick=run;$('#output').addEventListener('click',e=>{const row=e.target.closest('[data-output]');if(row)inspectOutput(+row.dataset.output);});
function inspectOutput(i){const row=state.result.rows[i];const original=state.lastInput.find(r=>r.event_id===row.event_id);showDialog('Before and after',`${original?'<p>Input with the same event_id</p><pre>'+esc(JSON.stringify(original,null,2))+'</pre>':'<p>Aggregated row or no event_id. Add <code>event_id</code> to the SELECT to trace rows back to their input.</p>'}<p>Flink output</p><pre>${esc(JSON.stringify(row,null,2))}</pre>`);}
$('#output').addEventListener('keydown',e=>{const row=e.target.closest('[data-output]');if(row&&(e.key==='Enter'||e.key===' ')){e.preventDefault();inspectOutput(+row.dataset.output);}});
$('#input-list').onclick=e=>{const b=e.target.closest('[data-event]');if(b)inspect(state.rows[+b.dataset.event]);};
$('#feed-toggle').onclick=()=>{state.feeding=!state.feeding;if(state.feeding)state.custom=false;renderInput();};
$('#regenerate').onclick=()=>{if(!state.busy)generate();};
$('#auto-run').onchange=e=>{state.auto=e.target.checked;clearTimeout(state.timer);if(state.auto&&!state.busy)run();};
$('#table-view').onclick=()=>setView('table');$('#json-view').onclick=()=>setView('json');
function setView(view){state.view=view;for(const v of ['table','json']){$(`#${v}-view`).classList.toggle('active',v===view);$(`#${v}-view`).setAttribute('aria-pressed',String(v===view));}renderOutput();}
function download(name,data){const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
$('#download').onclick=()=>{if(state.result)download(`flow-output-${state.batch}.json`,state.result.rows);};
$('#export-input').onclick=async()=>{if(!state.captureId)return;try{const n=await streamRequest('/api/capture/export?capture_id='+encodeURIComponent(state.captureId));download(`flow-capture-${state.captureId.slice(0,8)}.json`,n);}catch(e){$('#capture-status').textContent=e.message;}};
$('#plan-button').onclick=()=>showDialog('Apache Flink plan',`<p>Logical and physical plan returned by the engine for the last completed run.</p><pre>${esc(state.result.plan)}</pre>`);
$('#schema-button').onclick=()=>{showDialog('Input table / telemetry',schemaDialog());};
$('#attributes-button').onclick=()=>{const keys=state.rows.length?keysFrom(state.rows):(ingestStatus?.attribute_keys||{});showDialog('Attributes seen',attributesDialog(keys,state.rows.length>0));};
$('#dialog-content').addEventListener('click',e=>{const ins=e.target.closest('[data-insert]');if(ins){insertAtCursor(activeEditor(),ins.dataset.insert);$('#dialog').close();return;}const attr=e.target.closest('[data-attr]');if(attr){insertAtCursor(activeEditor(),jsonValue(attr.dataset.attr));$('#dialog').close();return;}const h=e.target.closest('[data-history]');if(h&&$('#dialog').dataset.kind){const kind=$('#dialog').dataset.kind;const entry=(JSON.parse(localStorage.getItem('flow-history-'+kind)||'[]'))[+h.dataset.history];if(entry){const target=kind==='capture'?$('#sql'):$('#continuous-sql');target.value=entry.sql;target.dispatchEvent(new Event('input'));}$('#dialog').close();}});
function activeEditor(){return $('#capture-workspace').hidden?$('#continuous-sql'):$('#sql');}
$('#history-button').onclick=()=>{$('#dialog').dataset.kind='capture';showDialog('Query history / snapshot',historyDialog('capture'));};
$('#capture-info').onclick=()=>showDialog('How snapshots work','<p>A capture reads the stream from now (or from the recent past, with <strong>Start from</strong>), applies env, service.name, the resource attributes and the condition to every event inside Flink, and keeps the first matches until it hits the event, size or time limit.</p><p>Each <strong>Run query</strong> runs the whole query over the same snapshot. Change the SQL as often as you like; the snapshot stays valid for five minutes. <strong>Repeat</strong> runs it again every 5 seconds.</p><p>The input preview shows up to 64 cards, but the SQL uses every kept event. <strong>Export input</strong> downloads the full snapshot.</p>');
$('#capture-where-help').onclick=e=>{e.preventDefault();showDialog('Filter condition',`<pre>${esc(whereHelp)}</pre>`);};
$('#input-edit').onclick=()=>{if(state.busy)return;showDialog('Insert JSON',`<p>Paste an array of 1 to 500 normalized records. OTLP envelopes are not decoded here. See the columns under Fields.</p><textarea id="json-input" spellcheck="false" aria-label="Telemetry records as JSON"></textarea><p id="json-error" class="dialog-error" role="alert"></p><div class="dialog-actions"><button id="use-json" class="run-button">Use these records</button></div>`);$('#json-input').value=JSON.stringify(state.rows.slice(0,3),null,2);$('#use-json').onclick=()=>{try{const rows=JSON.parse($('#json-input').value);if(!Array.isArray(rows)||!rows.length||rows.length>500||rows.some(r=>!r||typeof r!=='object'||Array.isArray(r)))throw new Error('Use an array of 1 to 500 objects.');state.uploadedRows=structuredClone(rows);$('#capture-mode option[value=custom]').disabled=false;$('#capture-mode').value='custom';document.querySelectorAll('.stream-option').forEach(e=>e.hidden=true);state.rows=rows;state.custom=true;state.feeding=false;state.captureId=null;$('#run').disabled=true;$('#capture-status').textContent='JSON loaded. Press Capture events to apply the filter.';renderInput();$('#dialog').close();}catch(e){$('#json-error').textContent=e.message;}};};
$('#dialog-close').onclick=()=>$('#dialog').close();$('#dialog').addEventListener('click',e=>{if(e.target===$('#dialog')){const r=$('#dialog').getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)$('#dialog').close();}});
$('#dialog').addEventListener('close',()=>{delete $('#dialog').dataset.kind;});

// Permalink: filter, condition and SQL of the visible tab live in the URL hash.
const hash=readHash();window.flowHash=hash;
let savedSQL;try{savedSQL=localStorage.getItem('flow-sql');}catch{}
setPreset('enrich');if(hash.m!=='stream'&&hash.sql){$('#sql').value=hash.sql;highlight();document.querySelectorAll('.preset').forEach(b=>b.classList.remove('active'));}else if(savedSQL){$('#sql').value=savedSQL;highlight();document.querySelectorAll('.preset').forEach(b=>b.classList.remove('active'));}
if(hash.m!=='stream'){if(hash.env!=null)$('#capture-env').value=hash.env;if(hash.svc!=null)$('#capture-service').value=hash.svc;if(hash.res!=null)$('#capture-resource').value=hash.res;if(hash.w!=null)$('#capture-where').value=hash.w;}
export function syncHash(){}
if(location.hash.length>1)try{history.replaceState(null,'',location.pathname+location.search);}catch{}
$('#share-link').onclick=async()=>{const hidden=$('#capture-workspace').hidden;const detail=hidden?window.flowStreamState?.():{m:'capture',env:$('#capture-env').value,svc:$('#capture-service').value,res:$('#capture-resource').value,w:$('#capture-where').value,sql:$('#sql').value};const p=new URLSearchParams();for(const [k,v] of Object.entries(detail||{}))if(v)p.set(k,v);const url=location.href.split('#')[0]+'#'+p.toString();try{await clipboard(url);$('#share-link').textContent='Link copied';}catch{showDialog('Link to this investigation',`<pre>${esc(url)}</pre>`);}setTimeout(()=>$('#share-link').textContent='Copy link',1800);};
state.rows=[];renderInput();$('#run').disabled=true;setInterval(()=>{if(state.feeding&&!state.busy){state.rows=[sample(),...state.rows].slice(0,12);renderInput();}},1500);
// Health: a loading state while the first check is pending, a clear error (with retry) if it fails.
let healthTimer;
async function checkHealth(){clearTimeout(healthTimer);try{const ctl=new AbortController();const t=setTimeout(()=>ctl.abort(),10000);const r=await fetch('/api/health',{signal:ctl.signal});clearTimeout(t);if(!r.ok)throw new Error();const h=await r.json();$('#version').textContent=h.version;$('#health-dot').classList.add('ready');$('#health-dot').title='Flink engine ready';$('#boot-banner').hidden=true;healthTimer=setTimeout(checkHealth,30000);}
 catch{$('#health-dot').classList.remove('ready');$('#health-dot').title=UNAVAILABLE;$('#boot-banner').hidden=false;$('#boot-banner').dataset.state='error';$('#boot-text').textContent=UNAVAILABLE;$('#boot-retry').hidden=false;healthTimer=setTimeout(checkHealth,5000);}}
$('#boot-retry').onclick=()=>location.reload();checkHealth();
const checkWhere=whereValidator($('#capture-where'),$('#capture-where-hint'));
function limitsSummary(){const mode=$('#capture-mode').value,lookback=Number($('#capture-lookback').value);const parts=[];if(dev&&mode!=='otlp')parts.push($('#capture-mode').selectedOptions[0].textContent);if(!['snapshot','custom'].includes(mode)){parts.push($('#stream-seconds').selectedOptions[0].textContent);parts.push(lookback?'from '+$('#capture-lookback').selectedOptions[0].textContent:'from now');parts.push(fmt(Number($('#capture-max-rows').value))+' events');parts.push($('#capture-max-bytes').selectedOptions[0].textContent);}$('#capture-limits-summary').textContent=parts.join(' / ');}
for(const id of ['capture-mode','stream-seconds','capture-lookback','capture-max-rows','capture-max-bytes','stream-rate'])$('#'+id).addEventListener('change',limitsSummary);limitsSummary();

function invalidateCapture(){state.captureId=null;$('#run').disabled=true;$('#capture-status').textContent='Filter changed. Capture again before running SQL.';renderInput();}
for(const id of ['capture-env','capture-service','capture-resource','capture-where'])$('#'+id).addEventListener('input',invalidateCapture);
function filterBody(){return {env:$('#capture-env').value,'service.name':$('#capture-service').value,resource:$('#capture-resource').value,where:$('#capture-where').value};}
$('#capture-button').onclick=async()=>{
 if(state.busy)return;
 if(!(await checkWhere())){$('#capture-status').textContent='Fix the condition, then capture.';return;}
 if($('#capture-mode').value!=='snapshot'&&!state.uploadedRows){await startStream();return;}
 state.busy=true;state.captureId=null;$('#run').disabled=true;$('#capture-button').disabled=true;
 for(const id of ['capture-env','capture-service','capture-resource','capture-where'])$('#'+id).disabled=true;
 $('#capture-status').textContent='Flink is checking the filter on every event…';
 try{
  const request=filterBody();
  if(state.uploadedRows)request.rows=state.uploadedRows;
  const capture=await streamRequest('/api/capture',request);
  state.captureId=capture.capture_id;state.rows=capture.rows;state.feeding=false;
  state.custom=false;
  $('#capture-status').textContent=`${capture.scanned} scanned / ${capture.matched} matched / ${capture.captured} captured. ${capture.partial?`${capture.omitted} left out. SQL and aggregates use only the ${capture.captured} captured. Narrow the filter to reduce the volume.`:'Complete capture of this batch.'} Valid for 5 minutes. Source: ${capture.source==='synthetic'?'synthetic':'uploaded JSON'}.`;
  $('#capture-status').classList.toggle('stale',capture.partial);
  if(state.result){$('#output-caption').textContent='Result of the previous capture. Run the query again';$('#output-caption').classList.add('stale');}
  $('#run').disabled=!capture.captured;
  renderInput();$('#input-caption').textContent='Snapshot / most recent events';$('#feed-label').textContent='SNAPSHOT';
 }catch(e){$('#capture-status').textContent=e.message;}
 finally{state.busy=false;$('#capture-button').disabled=false;for(const id of ['capture-env','capture-service','capture-resource','capture-where'])$('#'+id).disabled=false;}
};

function streamControls(busy){
 state.busy=busy;
 for(const id of ['capture-button','capture-env','capture-service','capture-resource','capture-where','capture-mode','stream-seconds','stream-rate','capture-max-rows','capture-max-bytes','capture-lookback','input-edit'])$('#'+id).disabled=busy;
 $('#stop-stream').disabled=!busy;$('#stop-stream').classList.toggle('is-active',busy);
 document.body.classList.toggle('capturing',busy);
}
async function streamRequest(path,body){
 let response;try{response=await fetch(path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});}catch{throw new Error(UNAVAILABLE);}
 const text=await response.text();let result;try{result=JSON.parse(text);}catch{throw new Error(friendlyError(response.status));}
 if(!response.ok)throw new Error(friendlyError(response.status,result.error));return result;
}
export async function startStream(overrides={}){
 state.captureId=null;state.rows=[];$('#run').disabled=true;streamControls(true);$('#stream-progress').hidden=false;
 for(const id of ['live-scanned','live-matched','live-omitted'])$('#'+id).textContent='0';
 $('#live-retained').textContent='0 / '+$('#capture-max-rows').value;$('#live-progress').value=0;renderInput();
 $('#capture-status').textContent='Starting the capture job in Flink…';
 if(state.result){$('#output-caption').textContent='Previous result / new capture running';$('#output-caption').classList.add('stale');}
 try{
  const lookback=Number($('#capture-lookback').value);
  const started=await streamRequest('/api/stream/start',{...filterBody(),seconds:Number($('#stream-seconds').value),rate:Number($('#stream-rate').value),source:$('#capture-mode').value==='otlp'?'otlp':'synthetic',max_rows:Number($('#capture-max-rows').value),max_bytes:Number($('#capture-max-bytes').value),lookback_seconds:lookback,...overrides});
  state.streamId=started.id;
  for(;;){
   const current=await streamRequest('/api/stream/'+state.streamId);
   state.rows=current.rows;state.feeding=false;state.custom=false;renderInput();
   $('#live-scanned').textContent=fmt(current.scanned);$('#live-matched').textContent=fmt(current.matched);$('#live-retained').textContent=`${current.captured} / ${current.max_rows}`;$('#live-omitted').textContent=fmt(current.omitted);$('#live-progress').value=100*current.scanned/current.event_budget;
   $('#input-caption').textContent=lookback?`Snapshot from ${lookback} s ago / refreshes every second`:'Recent snapshot / refreshes every second';$('#feed-label').textContent=current.phase==='capturing'?'CAPTURING':'SNAPSHOT';
   $('#capture-status').textContent=current.phase==='starting'?'Starting capture…':current.phase==='stopping'?'Stopping capture…':`Capturing / ${fmt(current.captured)} events kept / ${current.filter}`;
   if(current.phase==='failed')throw new Error((current.error||'The capture job failed.')+' Try again.');
   if(['completed','stopped'].includes(current.phase)){
    state.captureId=current.capture_id;
    if(state.result)$('#output-caption').textContent='Result of the previous capture. Run the query on the new snapshot';
    const reason={max_rows:'event limit',max_bytes:'data limit',time_limit:'duration reached',user:'stopped by you',deadline:'time limit'};$('#capture-status').textContent=current.captured?`Capture ${current.phase==='stopped'?'stopped':'complete'} / ${fmt(current.captured)} events / ${(current.elapsed_ms/1000).toFixed(1)} s / ${reason[current.reason]||current.reason}${lookback?` / from ${lookback} s before start`:''} / ${current.filter} / available for 5 min`:`No events matched ${current.filter}. Widen the filter or start from earlier, then capture again.`;
    $('#capture-status').classList.toggle('stale',current.partial);$('#run').disabled=!current.captured;$('#input-caption').textContent=`Snapshot / ${current.captured} events / up to 64 shown` ;break;
   }
   await new Promise(resolve=>setTimeout(resolve,1000));
  }
 }catch(e){$('#capture-status').textContent=e.message;$('#run').disabled=true;}
 finally{streamControls(false);state.streamId=null;renderInput();}
}
$('#stop-stream').onclick=async()=>{
 if(!state.streamId)return;$('#stop-stream').disabled=true;
 try{await streamRequest('/api/stream/'+state.streamId+'/stop',{});}catch(e){$('#capture-status').textContent=e.message;$('#stop-stream').disabled=false;}
};
$('#capture-mode').onchange=()=>{invalidateCapture();if($('#capture-mode').value!=='custom'){state.uploadedRows=null;state.custom=false;state.rows=[];$('#capture-mode option[value=custom]').disabled=true;}$('#stream-progress').hidden=true;document.querySelectorAll('.stream-option').forEach(e=>e.hidden=['snapshot','custom'].includes($('#capture-mode').value));$('.synthetic-rate').hidden=$('#capture-mode').value!=='live';renderInput();};

// Handoff to the live tab: the same filter, condition and SQL, ready to start.
$('#to-stream').onclick=()=>{window.flowToStream?.({env:$('#capture-env').value,service:$('#capture-service').value,resource:$('#capture-resource').value,where:$('#capture-where').value,sql:$('#sql').value});};
// The live tab can ask for a frozen slice of the recent past with its own filter.
window.flowFreeze=async({env,service,resource='',where,seconds=30})=>{
 if(state.busy)return false;
 $('#capture-env').value=env;$('#capture-service').value=service;$('#capture-resource').value=resource;$('#capture-where').value=where;$('#capture-lookback').value=String(seconds);$('#capture-mode').value='otlp';$('#capture-max-rows').value='1000';limitsSummary();
 state.captureId=null;$('#run').disabled=true;syncHash();await startStream();return true;
};

let ingestStatus;
async function refreshIngest(){
 try{const response=await fetch('/api/ingest/status');if(!response.ok)throw new Error();ingestStatus=await response.json();const active=ingestStatus.resources.filter(r=>Date.now()-r.last_seen_ms<10000);$('#ingest-status').textContent=`${active.length} active resources / ${fmt(ingestStatus.received)} events received / spans ${fmt(ingestStatus.signals.span||0)} / logs ${fmt(ingestStatus.signals.log||0)} / metrics ${fmt(ingestStatus.signals.metric||0)}${Date.now()-ingestStatus.last_received_ms>10000?' / no recent input':''}`;
  const services=[...new Set(ingestStatus.resources.map(r=>r.service))].sort(),envs=[...new Set(ingestStatus.resources.map(r=>r.env))].sort();
  $('#service-options').innerHTML=services.map(s=>`<option value="${esc(s)}">`).join('');$('#env-options').innerHTML=envs.map(s=>`<option value="${esc(s)}">`).join('');}
 catch{$('#ingest-status').textContent='OTLP input unavailable.';}
}
$('#resource-button').onclick=()=>{if(!ingestStatus)return;showDialog('Resources sending OTLP',`<p>An independent generator, active even with no capture open. Fictitious resources, real OTLP transport.</p><table><thead><tr><th>Service</th><th>Instance</th><th>Environment</th><th>Last signal</th></tr></thead><tbody>${ingestStatus.resources.map(r=>`<tr><td>${esc(r.service)}</td><td>${esc(r.instance)}</td><td>${esc(r.env)}</td><td>${esc(r.signal||'')} / ${timeLabel(new Date(r.last_seen_ms).toISOString())}</td></tr>`).join('')}</tbody></table>`);};
refreshIngest();setInterval(refreshIngest,3000);
window.flowIngestStatus=()=>ingestStatus;
