import { esc,fmt,$,schema,streamSchema,whereHelp,eventCard,table,windowChart,sparkline,attachEditor,remember,historyDialog,readHash,schemaDialog,attributesDialog,keysFrom,whereValidator,rowKey,timeLabel,friendlyError,UNAVAILABLE } from './ui.js';
// Served behind a path prefix (the nochaos portal proxies /flow-lab/): every absolute
// request is resolved against this module's own location.
const BASE=new URL('./',import.meta.url).pathname;
const fetch=(input,init)=>globalThis.fetch(typeof input==='string'&&input.startsWith('/')?BASE+input.slice(1):input,init);

const examples={
 enrich:`SELECT event_id, service, signal,
  CASE WHEN duration_ms > 300 THEN 'slow' ELSE 'normal' END AS latency,
  duration_ms, status_code, trace_id,
  source_offset, filter_version
FROM telemetry`,
 aggregate:`SELECT service, filter_version, COUNT(*) AS events,
  ROUND(AVG(duration_ms), 2) AS avg_ms
FROM telemetry
GROUP BY service, filter_version`,
 latency:`SELECT service, COUNT(*) AS spans,
  ROUND(P50(duration_ms), 1) AS p50_ms,
  ROUND(P95(duration_ms), 1) AS p95_ms,
  ROUND(P99(duration_ms), 1) AS p99_ms
FROM telemetry
WHERE signal = 'span'
GROUP BY service`,
 errors:`SELECT service, signal, COUNT(*) AS errors,
  MAX(event_time) AS last_seen
FROM telemetry
WHERE span_status = 'ERROR' OR severity IN ('ERROR', 'FATAL') OR status_code >= 500
GROUP BY service, signal`,
 window:`SELECT window_start, window_end, service,
  filter_version, COUNT(*) AS events,
  ROUND(P95(duration_ms), 1) AS p95_ms
FROM TABLE(TUMBLE(TABLE telemetry,
  DESCRIPTOR(event_ts), INTERVAL '10' SECOND))
GROUP BY window_start, window_end, service, filter_version`
};
$('#continuous-workspace').innerHTML=`
<section class="filter-card continuous-controls" aria-label="Streaming filter">
<div class="filter-grid">
<label class="field env">env<input id="continuous-env" value="prod" list="env-options"></label>
<label class="field service">service.name<input id="continuous-service" value="checkout-api" list="service-options"></label>
<label class="field resource" title="Resource attributes of the event's OTLP resource, exact or with * as a wildcard; separate pairs with commas">Resource attributes (optional)<input id="continuous-resource" placeholder="k8s.namespace.name=shop, host.name=web-*" spellcheck="false" autocomplete="off"></label>
<label class="field where"><span class="label-row">Condition (optional) <span class="label-tools"><span id="continuous-where-hint" class="where-hint" role="status"></span><button type="button" class="text-button help" id="continuous-where-help" title="Condition syntax" aria-label="Condition syntax">?</button></span></span><input id="continuous-where" placeholder="status_code >= 500 AND attributes.http.route LIKE '/v1/%'" spellcheck="false" autocomplete="off"></label>
<div class="field actions"><button id="continuous-filter" class="run-button secondary" disabled title="Apply env, service.name, resource attributes and condition to the running job">Apply filter live</button><button id="continuous-start" class="run-button">Start streaming</button><button id="continuous-stop" class="run-button stop-button" disabled>Stop</button></div>
</div>
<details class="session-budget"><summary>Session limits <span class="limits-summary" id="continuous-limits-summary"></span><span id="continuous-guard"></span></summary><div class="filter-grid secondary">
<label class="field">Matches<input id="budget-matched" type="number" min="1" max="10000000" value="1000000"></label>
<label class="field">Events read<input id="budget-scanned" type="number" min="1" max="100000000" value="10000000"></label>
<label class="field">Data read<select id="budget-bytes"><option value="536870912">512 MiB</option><option value="2147483648">2 GiB</option><option value="8589934592">8 GiB</option></select></label>
<label class="field">Duration<select id="budget-seconds"><option value="60">1 minute</option><option value="300">5 minutes</option><option value="3600" selected>1 hour</option></select></label>
<label class="field" title="Conservative limit on distinct group keys, per SQL version">Group keys<input id="budget-keys" type="number" min="1" max="100000" value="10000"></label>
<label class="field">Max replay<input id="budget-replay" type="number" min="1" max="10000000" value="1000000"></label>
</div></details>
<p id="continuous-status" class="status-line" role="status"></p>
</section>
<div class="continuous-metrics" hidden><div><span>SQL VERSION</span><strong id="continuous-version">n/a</strong></div><div><span>FILTER VERSION</span><strong id="continuous-rule">n/a</strong></div><div><span>FILTERED EVENTS</span><strong id="continuous-matched">0</strong></div><div><span>OUTPUT CHANGES</span><strong id="continuous-changes">0</strong></div><div><span>EVENTS READ</span><strong id="continuous-offset">n/a</strong></div></div>
<div class="flow-progress" aria-label="Read progress">
<span title="Kafka offsets per second, including control records">Incoming <strong id="flow-incoming">n/a</strong><span id="flow-spark-in" class="spark-slot"></span></span>
<span title="Records read by the filter per second; does not confirm the SQL finished">Read <strong id="flow-read">n/a</strong><span id="flow-spark-read" class="spark-slot"></span></span>
<span title="Estimate from the offsets of every partition, before the filter. Includes Kafka control positions">Backlog <strong id="flow-backlog">n/a</strong></span>
<span title="Time between the Kafka write and the last filter read; not SQL output latency">Read delay <strong id="flow-delay">n/a</strong></span>
<span id="flow-freshness" role="status">Waiting for measurement</span>
</div>
<div class="workspace-toolbar"><div class="toolbar-controls"><button id="to-capture" class="handoff" title="Freeze the last 30 seconds of this filter as a snapshot in the Snapshot tab">Freeze last 30 s</button></div></div>
<section class="workspace continuous-panels">
<article class="panel input-panel"><div class="panel-heading"><div><h2>Input</h2><span class="count" id="continuous-input-count">0</span></div><span class="live-label" id="continuous-feed-label">OTLP</span></div><div class="panel-sub"><span id="continuous-input-caption">Input preview / up to 30 events</span><button class="text-button" id="continuous-export-input" title="Download the visible input sample">Export sample</button></div><div id="continuous-input" class="input-list"><div class="empty">Press Start streaming to process events live.</div></div></article>
<article class="panel editor-panel"><div class="panel-heading"><div><h2>SQL query</h2></div><button class="text-button" id="continuous-history" title="Queries applied in this tab">History</button></div><div class="presets"><div class="preset-list"><button class="preset" data-stream-preset="enrich">Enrich</button><button class="preset" data-stream-preset="aggregate">Aggregate</button><button class="preset" data-stream-preset="latency">Latency</button><button class="preset" data-stream-preset="errors">Errors</button><button class="preset" data-stream-preset="window">10 s window</button></div><label class="auto-label" title="Apply the SQL 1.5 s after your last edit"><input type="checkbox" id="continuous-auto"><span class="toggle-track"></span>Apply as I type</label></div><div class="editor-wrap"><div id="continuous-lines" class="code-lines" aria-hidden="true">1</div><div class="code-area"><pre id="continuous-highlight" class="code-highlight" aria-hidden="true"></pre><textarea id="continuous-sql" class="code-input" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="Streaming SQL"></textarea></div></div><div class="editor-hint"><span>Table: <code>telemetry</code></span><span class="panel-actions"><button class="text-button" id="continuous-attributes">Attributes</button><button class="text-button" id="continuous-schema">Fields</button><button id="continuous-info" class="text-button">How it works</button></span></div><div class="run-area"><button id="continuous-apply" class="run-button" disabled title="Start streaming first">Apply SQL</button></div></article>
<article class="panel output-panel"><div class="panel-heading"><div><h2>Output</h2><span id="continuous-output-count" class="count">0</span></div><div class="view-switch" aria-label="Output format"><button id="continuous-table-view" class="active" aria-pressed="true">Table</button><button id="continuous-json-view" aria-pressed="false">JSON</button></div></div><div class="panel-sub"><span id="continuous-preview">Up to 200 rows shown</span><button id="continuous-download" class="text-button">Export JSON</button></div><div id="continuous-error" class="panel-error" role="alert" hidden></div><div id="continuous-chart"></div><div id="continuous-output" class="output-body"><div class="empty">Start streaming to see live results.</div></div></article></section>
<section class="execution-bar"><div class="metrics"><div title="Events admitted into the SQL, after the filter and budgets; does not confirm the output"><span>IN QUERY</span><strong id="continuous-admitted">0</strong></div><div><span>ROWS SHOWN</span><strong id="continuous-result-rows">0</strong></div><div title="Time since this SQL version started, including startup and replay"><span>ACTIVE TIME</span><strong id="continuous-elapsed">0 s</strong></div></div><span id="continuous-job" hidden></span><span id="continuous-detail" hidden></span><button id="continuous-plan" class="quiet-button">Flink plan</button></section>`;
let current=null,dirty=false,busy=false,timer,visible=false,hydrated=false,filterDirty=false,requestEpoch=0,previousRows=null,previousColumns='',view='table';
$('#continuous-table-view').onclick=()=>setView('table');$('#continuous-json-view').onclick=()=>setView('json');
function setView(next){view=next;for(const v of ['table','json']){$(`#continuous-${v}-view`).classList.toggle('active',v===next);$(`#continuous-${v}-view`).setAttribute('aria-pressed',String(v===next));}if(current)render();}
const rates={incoming:[],read:[]};
for(const id of ['continuous-env','continuous-service','continuous-resource','continuous-where'])$('#'+id).addEventListener('input',()=>{filterDirty=true;syncHash();});
const hash=window.flowHash||readHash();
try{$('#continuous-sql').value=(hash.m==='stream'&&hash.sql)||localStorage.getItem('flow-stream-sql')||examples.enrich;}catch{$('#continuous-sql').value=examples.enrich;}
if(hash.m==='stream'){if(hash.env!=null)$('#continuous-env').value=hash.env;if(hash.svc!=null)$('#continuous-service').value=hash.svc;if(hash.res!=null)$('#continuous-resource').value=hash.res;if(hash.w!=null)$('#continuous-where').value=hash.w;filterDirty=Boolean(hash.env||hash.svc||hash.res||hash.w);}
const editor=attachEditor($('#continuous-sql'),$('#continuous-highlight'),$('#continuous-lines'));
const checkWhere=whereValidator($('#continuous-where'),$('#continuous-where-hint'));
function limitsSummary(){const sec=Number($('#budget-seconds').value),bytes=Number($('#budget-bytes').value);const short=n=>n>=1e6?(n/1e6).toLocaleString('en-US')+' M':n>=1e3?(n/1e3).toLocaleString('en-US')+' k':String(n);$('#continuous-limits-summary').textContent=`${sec>=3600?sec/3600+' h':sec/60+' min'} / ${short(Number($('#budget-matched').value))} matches / ${short(Number($('#budget-scanned').value))} read / ${bytes>=1073741824?bytes/1073741824+' GiB':bytes/1048576+' MiB'} / ${short(Number($('#budget-keys').value))} keys`;}
document.querySelectorAll('.session-budget input,.session-budget select').forEach(el=>el.addEventListener('change',limitsSummary));limitsSummary();
function mode(live){visible=live;$('#capture-workspace').hidden=live;$('#continuous-workspace').hidden=!live;for(const [id,on] of [['capture',!live],['continuous',live]]){$('#mode-'+id).classList.toggle('active',on);$('#mode-'+id).setAttribute('aria-pressed',String(on));}if(live){refresh();syncHash();}else window.dispatchEvent(new Event('flow-capture-shown'));}
$('#mode-capture').onclick=()=>mode(false);$('#mode-continuous').onclick=()=>mode(true);
if(hash.m==='stream')mode(true);
function streamState(){return {m:'stream',env:$('#continuous-env').value,svc:$('#continuous-service').value,res:$('#continuous-resource').value,w:$('#continuous-where').value,sql:$('#continuous-sql').value};}
function syncHash(){}
window.flowStreamState=streamState;
async function api(path,data){let r;try{r=await fetch('/api/continuous'+path,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});}catch{throw new Error(UNAVAILABLE);}const text=await r.text();let n;try{n=JSON.parse(text);}catch{throw new Error(friendlyError(r.status));}if(!r.ok)throw new Error(friendlyError(r.status,n.error));return n;}
const active=()=>current&&!['idle','failed','stopped','stopping','limited','limiting'].includes(current.phase);
function controls(){const on=active();document.querySelectorAll('.session-budget input,.session-budget select').forEach(el=>el.disabled=busy||on);$('#continuous-start').disabled=busy||on;$('#continuous-start').textContent=on?'Streaming':busy?'Starting…':'Start streaming';$('#continuous-apply').title=on?'Apply the SQL to the running job (Ctrl+Enter)':'Start streaming first';$('#continuous-stop').disabled=busy||!on;$('#continuous-stop').classList.toggle('is-active',Boolean(on&&!busy));$('#continuous-apply').disabled=busy||!on||['applying','starting'].includes(current?.phase);$('#continuous-filter').disabled=busy||!on;$('#to-capture').disabled=busy;}
function fail(e){$('#continuous-error').hidden=false;$('#continuous-error').textContent=e.message;}
async function action(path,data){if(busy)return;busy=true;requestEpoch++;controls();try{current=await api(path,data);$('#continuous-error').hidden=true;render();return true;}catch(e){fail(e);return false;}finally{busy=false;controls();}}
function filterBody(){return {env:$('#continuous-env').value,'service.name':$('#continuous-service').value,resource:$('#continuous-resource').value,where:$('#continuous-where').value};}
$('#continuous-start').onclick=async()=>{if(!(await checkWhere())){fail(new Error('Fix the condition, then start.'));return;}$('#continuous-output').innerHTML='<div class="empty">Starting a new session…</div>';$('#continuous-chart').innerHTML='';$('#continuous-input').innerHTML='';$('#continuous-output-count').textContent='0';previousRows=null;rates.incoming=[];rates.read=[];if(await action('/start',{...filterBody(),sql:$('#continuous-sql').value,budget:{max_matched:Number($('#budget-matched').value),max_scanned:Number($('#budget-scanned').value),max_bytes:Number($('#budget-bytes').value),seconds:Number($('#budget-seconds').value),max_replay_events:Number($('#budget-replay').value),max_state_keys:Number($('#budget-keys').value)}})){dirty=false;hydrated=true;remember('stream',$('#continuous-sql').value);}};
$('#continuous-stop').onclick=()=>action('/stop',{});
$('#continuous-filter').onclick=async()=>{if(!(await checkWhere())){fail(new Error('Fix the condition, then apply.'));return;}action('/filter',filterBody());};
async function apply(){clearTimeout(timer);if(!active())return;if(busy||['starting','applying'].includes(current.phase)){timer=setTimeout(apply,1500);return;}const sent=$('#continuous-sql').value;if(await action('/sql',{sql:sent})){dirty=$('#continuous-sql').value!==sent;previousRows=null;remember('stream',sent);}}
$('#continuous-apply').onclick=apply;
function edited(){dirty=true;clearTimeout(timer);try{localStorage.setItem('flow-stream-sql',$('#continuous-sql').value);}catch{}syncHash();if($('#continuous-auto').checked&&active())timer=setTimeout(apply,1500);}
$('#continuous-sql').addEventListener('input',edited);
$('#continuous-sql').onkeydown=e=>{if((e.metaKey||e.ctrlKey)&&e.key==='Enter'){e.preventDefault();e.stopPropagation();apply();}};
$('#continuous-auto').onchange=()=>{if($('#continuous-auto').checked&&dirty)edited();};
document.querySelectorAll('[data-stream-preset]').forEach(b=>b.onclick=()=>{$('#continuous-sql').value=examples[b.dataset.streamPreset];editor.refresh();edited();});
function formatElapsed(ms){const seconds=Math.floor(ms/1000);return seconds<60?seconds+' s':Math.floor(seconds/60)+' min '+String(seconds%60).padStart(2,'0')+' s';}
function showDialog(title,html){$('#dialog-title').textContent=title;$('#dialog-content').innerHTML=html;if(!$('#dialog').open)$('#dialog').showModal();}
function render(){if(!current)return;controls();if(current.phase==='idle'){$('#continuous-status').textContent='No live session. Press Start streaming.';return;}
 const limits={max_matched:'matches',max_scanned:'events read',max_bytes:'bytes read',seconds:'duration',max_state_keys:'group keys',max_state_key_bytes:'key bytes'};
 const labels={starting:'Starting',replaying:'Replaying from Kafka',applying:'Applying SQL / new job',running:'Running',stopping:'Stopping',stopped:'Session stopped. Press Start streaming for a new one',failed:'Session failed. Start streaming again',limited:'Limit reached',limiting:'Stopping at limit'};
 $('#continuous-status').textContent=`${labels[current.phase]||current.phase} / SQL v${current.version}${current.requested_version!==current.version?' / v'+current.requested_version:''} / filter v${current.filter_version}${current.requested_filter_version!==current.filter_version?' / v'+current.requested_filter_version+' pending':''}${current.filter?' / '+current.filter:''}`;
 if(current.limit_reason)$('#continuous-status').textContent+=` / ${limits[current.limit_reason]||current.limit_reason} limit reached, partial preview. Start a new session to continue`;
 const progress=current.progress||{},live=progress.available&&progress.active;
 if(live){rates.incoming.push(progress.incoming_positions_per_second);rates.read.push(progress.read_events_per_second);if(rates.incoming.length>60){rates.incoming.shift();rates.read.shift();}}
 $('#flow-incoming').textContent=live?fmt(progress.incoming_positions_per_second)+'/s':'n/a';$('#flow-spark-in').innerHTML=live?sparkline(rates.incoming):'';
 $('#flow-read').textContent=live?fmt(progress.read_events_per_second)+'/s':'n/a';$('#flow-spark-read').innerHTML=live?sparkline(rates.read):'';
 $('#flow-backlog').textContent=progress.available?fmt(progress.backlog_positions)+' pos.':'n/a';
 $('#flow-delay').textContent=live&&progress.last_read_at&&Date.now()-progress.last_read_at<5000?fmt(progress.last_read_delay_ms)+' ms':'n/a';
 $('#flow-freshness').textContent=!progress.active?'Session inactive':!progress.available?'Measurement unavailable':progress.backlog_positions>1000?'Reading behind':'Measurement current';
 $('#flow-freshness').classList.toggle('behind',Boolean(progress.active&&(!progress.available||progress.backlog_positions>1000)));
 $('#continuous-guard').textContent=current.query_guard?.stateful?`${fmt(current.query_guard.key_combinations)} / ${fmt(current.budget.max_state_keys)} key combinations admitted`:'Query without aggregation';
 $('#continuous-preview').title=progress.output_age_ms==null?'No output yet':`Output last changed ${fmt(Math.floor(progress.output_age_ms/1000))} s ago. Windows may wait for the watermark.`;
 $('#continuous-admitted').textContent=fmt(current.matched);$('#continuous-elapsed').textContent=formatElapsed(current.sql_elapsed_ms||0);$('#continuous-result-rows').textContent=fmt(current.rows.length);
 $('#continuous-version').textContent='v'+current.version;$('#continuous-rule').textContent='v'+current.filter_version;$('#continuous-matched').textContent=fmt(current.matched);$('#continuous-changes').textContent=fmt(current.changes);$('#continuous-offset').textContent=fmt(current.scanned);
 $('#continuous-job').textContent=current.job_id?`Flink / ${current.job_id.slice(0,16)} / ${labels[current.phase]}`:'Starting job…';
 $('#continuous-detail').textContent=`${current.partitions} partitions / replay on every SQL change / limit ${current.budget?.max_matched?.toLocaleString('en-US')||'configured'} matches`;
 $('#continuous-input').innerHTML=[...current.input].reverse().map((r,i)=>eventCard(r,`data-input="${current.input.length-1-i}"`)).join('')||`<div class="empty">${active()?'Waiting for events that match the filter.':'Press Start streaming to process events live.'}</div>`;
 $('#continuous-output-count').textContent=current.rows.length;$('#continuous-input-count').textContent=current.input.length;$('#continuous-feed-label').textContent=active()?'LIVE':'OTLP';
 $('#continuous-preview').textContent=current.preview_evictions?`Partial preview / ${current.preview_evictions} rows left the view`:active()?'Up to 200 rows / live results':'Up to 200 rows / last results of the session';
 const columnsKey=current.columns.join();const previous=previousRows&&previousColumns===columnsKey?previousRows:null;
 $('#continuous-chart').innerHTML=current.rows.length&&view==='table'?windowChart(current.columns,current.rows):'';
 $('#continuous-output').innerHTML=!current.rows.length?`<div class="empty">${active()?'Waiting for output. Windows close as event time moves on.':'No output from this session. Start streaming again.'}</div>`:view==='json'?`<pre>${esc(JSON.stringify(current.rows,null,2))}</pre>`:table(current.columns,current.rows,{previous,rowAttr:(row,i)=>`data-output="${i}" tabindex="0"`});
 previousRows=new Map(current.rows.map(r=>[rowKey(current.columns,r),r]));previousColumns=columnsKey;
 if(current.error)fail(new Error(current.error));
}
async function refresh(){if(!visible||busy)return;try{const epoch=requestEpoch,next=await api('');if(busy||epoch!==requestEpoch)return;current=next;if(!hydrated&&active()){if(!dirty){$('#continuous-sql').value=current.requested_sql;editor.refresh();}if(!filterDirty){$('#continuous-env').value=current.env;$('#continuous-service').value=current.service;$('#continuous-resource').value=current.resource||'';$('#continuous-where').value=current.where||'';}for(const [field,key] of [['matched','max_matched'],['scanned','max_scanned'],['bytes','max_bytes'],['seconds','seconds'],['replay','max_replay_events'],['keys','max_state_keys']]){if(current.budget){const el=$('#budget-'+field),value=String(current.budget[key]);if(el.tagName==='SELECT'&&![...el.options].some(o=>o.value===value))el.add(new Option(value,value));el.value=value;}}hydrated=true;limitsSummary();}if(active()&&!dirty&&current.requested_sql&&$('#continuous-sql').value!==current.requested_sql){$('#continuous-sql').value=current.requested_sql;editor.refresh();}render();}catch(e){fail(e);}}
function download(name,data){const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
$('#continuous-download').onclick=()=>{if(!current)return;download(`flow-stream-v${current.version}.json`,{version:current.version,filter:current.filter,sql:current.sql,preview_only:true,columns:current.columns,rows:current.rows});};
$('#continuous-export-input').onclick=()=>{if(!current)return;download(`flow-stream-input-sample.json`,{filter:current.filter,sample_only:true,rows:current.input});};
$('#continuous-info').onclick=()=>showDialog('How live updates work','<p>The filter (env, service.name, resource attributes and condition) changes inside the same job and applies to the next events. State already built up stays. Use <code>filter_version</code> in the GROUP BY to separate results.</p><p>A SQL change starts a new job and replays history from the start of the session. Ingestion continues in Kafka during the switch.</p><p>The page shows up to 30 input events and 200 output rows. Processing uses every accepted event, within the session limits. SQL changes also respect the replay limit.</p><p>Click an output row to see its source event (queries without aggregation, with <code>event_id</code> in the SELECT) or up to three recent events of its group (GROUP BY queries whose columns appear in the output).</p>');
$('#continuous-plan').onclick=()=>{if(!current)return;showDialog('Streaming plan / v'+current.version,'<pre>'+esc(current.plan)+'</pre>');};
$('#continuous-where-help').onclick=e=>{e.preventDefault();showDialog('Filter condition',`<pre>${esc(whereHelp)}</pre>`);};
$('#continuous-schema').onclick=()=>showDialog('Input table / telemetry (streaming)',schemaDialog(streamSchema));
$('#continuous-attributes').onclick=()=>{const keys=current?.input?.length?keysFrom(current.input):(window.flowIngestStatus?.()?.attribute_keys||{});showDialog('Attributes seen',attributesDialog(keys,Boolean(current?.input?.length)));};
$('#continuous-history').onclick=()=>{$('#dialog').dataset.kind='stream';showDialog('Query history / streaming',historyDialog('stream'));};
$('#continuous-input').addEventListener('click',e=>{const b=e.target.closest('[data-input]');if(b&&current)showDialog('Input event',`<pre>${esc(JSON.stringify(current.input[+b.dataset.input],null,2))}</pre>`);});
// Drill-down: every output row can be traced back to the events behind it.
async function drill(i){if(!current)return;const row=current.rows[i];if(!row)return;
 showDialog('Source of this row','<p>Looking up the events behind this row…</p>');
 try{const n=await api('/samples',{row});
  const out=`<p>Flink output / SQL v${esc(n.version)}</p><pre>${esc(JSON.stringify(row,null,2))}</pre>`;
  if(n.mode==='event')showDialog('Source of this row',n.available?`<p>Source event (event_id ${esc(row.event_id)})</p><pre>${esc(JSON.stringify(n.event,null,2))}</pre>${out}`:`<p class="dialog-error">${esc(n.reason)}</p>${out}`);
  else showDialog('Events in this group',n.available?`<p>${fmt(n.seen)} event(s) admitted for key <code>${esc(JSON.stringify(n.key))}</code> in this SQL version. Showing the ${n.samples.length} most recent (limit ${n.limit}).</p>${n.samples.map(s=>`<pre>${esc(JSON.stringify(s,null,2))}</pre>`).join('')}${out}`:`<p class="dialog-error">${esc(n.reason)}</p>${out}`);
 }catch(e){showDialog('Source of this row',`<p class="dialog-error">${esc(e.message)}</p>`);}
}
$('#continuous-output').addEventListener('click',e=>{const tr=e.target.closest('[data-output]');if(tr)drill(+tr.dataset.output);});
$('#continuous-output').addEventListener('keydown',e=>{const tr=e.target.closest('[data-output]');if(tr&&(e.key==='Enter'||e.key===' ')){e.preventDefault();drill(+tr.dataset.output);}});
// Handoffs between the two tabs.
window.flowToStream=({env,service,resource='',where,sql})=>{$('#continuous-env').value=env;$('#continuous-service').value=service;$('#continuous-resource').value=resource;$('#continuous-where').value=where;filterDirty=true;if(!active()){$('#continuous-sql').value=sql.replace(/;\s*$/,'');editor.refresh();edited();}mode(true);$('#continuous-error').hidden=true;$('#continuous-status').textContent=active()?'Filter copied from the snapshot. Press Apply filter live to use it in this session.':'Filter, condition and SQL copied from the snapshot. Press Start streaming.';};
$('#to-capture').onclick=async()=>{const ok=await window.flowFreeze?.({env:$('#continuous-env').value,service:$('#continuous-service').value,resource:$('#continuous-resource').value,where:$('#continuous-where').value,seconds:30});if(ok!==false)mode(false);};
setInterval(refresh,1000);
