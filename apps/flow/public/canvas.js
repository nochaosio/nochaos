// Canvas view: filter, SQL and output as three boxes on a board. Same APIs as the panel view.
// On narrow screens (<= 760 px) the board turns into a plain vertical page: no pan, no zoom.
import { wordmarkRuns } from './wordmark.js';
import { esc,fmt,$,schema,streamSchema,whereHelp,eventCard,table,windowChart,sparkline,attachEditor,insertAtCursor,remember,historyDialog,readHash,clipboard,schemaDialog,attributesDialog,keysFrom,jsonValue,whereValidator,rowKey,friendlyError,UNAVAILABLE } from './ui.js';
// Served behind a path prefix (the nochaos portal proxies /flow-lab/): every absolute
// request is resolved against this module's own location.
const BASE=new URL('./',import.meta.url).pathname;
const fetch=(input,init)=>globalThis.fetch(typeof input==='string'&&input.startsWith('/')?BASE+input.slice(1):input,init);

const {runs,width,height}=wordmarkRuns('nochaos');
$('.wordmark').innerHTML=`<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="nochaos">${runs.map(r=>`<rect x="${r.x}" y="${r.y}" width="${r.w}" height="1"/>`).join('')}</svg><span>/</span><strong>flow</strong>`;
const presets={
 capture:{
  enrich:["enrich",`SELECT\n  event_id, service, signal,\n  ROUND(duration_ms / 1000, 3) AS duration_s,\n  CASE\n    WHEN status_code >= 500 OR span_status = 'ERROR' OR severity IN ('ERROR', 'FATAL') THEN 'error'\n    WHEN duration_ms > 300 THEN 'slow'\n    ELSE 'healthy'\n  END AS health,\n  trace_id\nFROM telemetry`],
  filter:["filter",`SELECT\n  event_id, service, signal,\n  duration_ms, status_code, severity, body\nFROM telemetry\nWHERE status_code >= 500\n   OR severity IN ('ERROR', 'FATAL')\n   OR duration_ms > 300`],
  aggregate:["aggregate",`SELECT\n  service, signal,\n  COUNT(*) AS events,\n  ROUND(AVG(duration_ms), 1) AS avg_ms,\n  SUM(CASE WHEN status_code >= 500 OR span_status = 'ERROR'\n      THEN 1 ELSE 0 END) AS errors\nFROM telemetry\nGROUP BY service, signal`],
  latency:["latency",`SELECT\n  service,\n  COUNT(*) AS spans,\n  ROUND(P50(duration_ms), 1) AS p50_ms,\n  ROUND(P95(duration_ms), 1) AS p95_ms,\n  ROUND(P99(duration_ms), 1) AS p99_ms,\n  ROUND(MAX(duration_ms), 1) AS max_ms\nFROM telemetry\nWHERE signal = 'span'\nGROUP BY service`],
  trace:["by trace",`SELECT\n  trace_id,\n  COUNT(*) AS events,\n  SUM(CASE WHEN signal = 'span' THEN 1 ELSE 0 END) AS spans,\n  SUM(CASE WHEN signal = 'log' THEN 1 ELSE 0 END) AS logs,\n  MAX(CASE WHEN span_status = 'ERROR' OR severity = 'ERROR' THEN 1 ELSE 0 END) AS has_error,\n  ROUND(MAX(duration_ms), 1) AS max_ms\nFROM telemetry\nWHERE trace_id IS NOT NULL\nGROUP BY trace_id\nORDER BY has_error DESC, max_ms DESC`],
  errors:["errors and logs",`SELECT\n  event_time, signal, service, trace_id,\n  COALESCE(severity, span_status) AS level,\n  COALESCE(body, metric) AS what,\n  duration_ms, status_code\nFROM telemetry\nWHERE span_status = 'ERROR' OR severity IN ('ERROR', 'FATAL') OR status_code >= 500\nORDER BY event_time DESC`],
  json:["extract json",`SELECT\n  event_id,\n  UPPER(service) AS service_name,\n  JSON_VALUE(attributes, '$.http.request.method') AS http_method,\n  JSON_VALUE(attributes, '$.http.route') AS route,\n  duration_ms\nFROM telemetry`]},
 stream:{
  enrich:["enrich",`SELECT event_id, service, signal,\n  CASE WHEN duration_ms > 300 THEN 'slow' ELSE 'normal' END AS latency,\n  duration_ms, status_code, trace_id,\n  source_offset, filter_version\nFROM telemetry`],
  aggregate:["aggregate",`SELECT service, filter_version, COUNT(*) AS events,\n  ROUND(AVG(duration_ms), 2) AS avg_ms\nFROM telemetry\nGROUP BY service, filter_version`],
  latency:["latency",`SELECT service, COUNT(*) AS spans,\n  ROUND(P50(duration_ms), 1) AS p50_ms,\n  ROUND(P95(duration_ms), 1) AS p95_ms,\n  ROUND(P99(duration_ms), 1) AS p99_ms\nFROM telemetry\nWHERE signal = 'span'\nGROUP BY service`],
  errors:["errors",`SELECT service, signal, COUNT(*) AS errors,\n  MAX(event_time) AS last_seen\nFROM telemetry\nWHERE span_status = 'ERROR' OR severity IN ('ERROR', 'FATAL') OR status_code >= 500\nGROUP BY service, signal`],
  window:["10 s window",`SELECT window_start, window_end, service,\n  filter_version, COUNT(*) AS events,\n  ROUND(P95(duration_ms), 1) AS p95_ms\nFROM TABLE(TUMBLE(TABLE telemetry,\n  DESCRIPTOR(event_ts), INTERVAL '10' SECOND))\nGROUP BY window_start, window_end, service, filter_version`]}
};
const st={mode:'capture',view:'table',
 cap:{captureId:null,rows:[],result:null,streamId:null,busy:false,batch:0,previous:null,auto:false,timer:null},
 str:{current:null,dirty:false,busy:false,hydrated:false,filterDirty:false,epoch:0,previousRows:null,previousColumns:'',rates:{incoming:[],read:[]},timer:null}};
const api=async(path,body)=>{let r;try{r=await fetch(path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});}catch{throw new Error(UNAVAILABLE);}const text=await r.text();let n;try{n=JSON.parse(text);}catch{throw new Error(friendlyError(r.status));}if(!r.ok)throw new Error(friendlyError(r.status,n.error));return n;};
const download=(name,data)=>{const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
function showDialog(title,html){$('#dialog-title').textContent=title;$('#dialog-content').innerHTML=html;if(!$('#dialog').open)$('#dialog').showModal();}
$('#dialog-close').onclick=()=>$('#dialog').close();$('#dialog').addEventListener('click',e=>{if(e.target===$('#dialog')){const r=$('#dialog').getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)$('#dialog').close();}});
const editor=attachEditor($('#sql'),$('#highlight'),$('#lines'));
const checkWhere=whereValidator($('#f-where'),$('#f-where-hint'));
const filterBody=()=>({env:$('#f-env').value,'service.name':$('#f-service').value,resource:$('#f-resource').value,where:$('#f-where').value});
const isStream=()=>st.mode==='stream';
const streamActive=()=>st.str.current&&!['idle','failed','stopped','stopping','limited','limiting'].includes(st.str.current.phase);

// ---- board: pan, zoom, drag, edges -----------------------------------------------------------
const canvas=$('#canvas'),world=$('#world'),edgeLayer=$('#edge-layer');
const view={x:0,y:0,z:1};
// Narrow screens get a stacked, scrolling page at scale 1 instead of a shrunken board.
const narrowQuery=matchMedia('(max-width: 760px)');
const narrow=()=>narrowQuery.matches;
function applyView(){if(narrow()){world.style.transform='';canvas.style.backgroundSize='';return;}world.style.transform=`translate(${view.x}px,${view.y}px) scale(${view.z})`;canvas.style.setProperty('--bg-x',view.x+'px');canvas.style.setProperty('--bg-y',view.y+'px');canvas.style.backgroundSize=`${24*view.z}px ${24*view.z}px`;}
function nodes(){return [$('#node-filter'),$('#node-query'),$('#node-out')];}
function fit(){if(narrow()){applyView();return;}const rects=nodes().map(n=>({x:n.offsetLeft,y:n.offsetTop,w:n.offsetWidth,h:n.offsetHeight}));const minX=Math.min(...rects.map(r=>r.x))-30,minY=Math.min(...rects.map(r=>r.y))-30,maxX=Math.max(...rects.map(r=>r.x+r.w))+30,maxY=Math.max(...rects.map(r=>r.y+r.h))+30;const cw=canvas.clientWidth,ch=canvas.clientHeight;view.z=Math.min(1.25,Math.max(.3,Math.min(cw/(maxX-minX),ch/(maxY-minY))));view.x=(cw-(maxX-minX)*view.z)/2-minX*view.z;view.y=(ch-(maxY-minY)*view.z)/2-minY*view.z;applyView();drawEdges();}
function zoomAt(factor,cx,cy){if(narrow())return;const z=Math.min(2.5,Math.max(.3,view.z*factor));view.x=cx-(cx-view.x)*(z/view.z);view.y=cy-(cy-view.y)*(z/view.z);view.z=z;applyView();}
$('#zoom-in').onclick=()=>zoomAt(1.2,canvas.clientWidth/2,canvas.clientHeight/2);$('#zoom-out').onclick=()=>zoomAt(1/1.2,canvas.clientWidth/2,canvas.clientHeight/2);$('#zoom-reset').onclick=fit;
canvas.addEventListener('wheel',e=>{if(narrow())return;if(e.target.closest('.feed,.out,.editor,.node-body'))return;e.preventDefault();if(e.ctrlKey||e.metaKey)zoomAt(Math.exp(-e.deltaY*0.0015),e.offsetX,e.offsetY);else{view.x-=e.deltaX;view.y-=e.deltaY;applyView();}},{passive:false});
let pan=null,drag=null;
canvas.addEventListener('pointerdown',e=>{if(narrow())return;const head=e.target.closest('[data-drag]');if(head&&!e.target.closest('button')){const node=head.closest('.node');drag={node,sx:e.clientX,sy:e.clientY,ox:node.offsetLeft,oy:node.offsetTop};node.setPointerCapture?.(e.pointerId);e.preventDefault();return;}
 if(e.target===canvas||e.target===world||e.target.closest('#edges')){pan={sx:e.clientX,sy:e.clientY,ox:view.x,oy:view.y};canvas.classList.add('panning');canvas.setPointerCapture?.(e.pointerId);}});
canvas.addEventListener('pointermove',e=>{if(drag){drag.node.style.left=Math.round(drag.ox+(e.clientX-drag.sx)/view.z)+'px';drag.node.style.top=Math.round(drag.oy+(e.clientY-drag.sy)/view.z)+'px';drawEdges();}else if(pan){view.x=pan.ox+(e.clientX-pan.sx);view.y=pan.oy+(e.clientY-pan.sy);applyView();}});
const endPointer=()=>{if(drag){saveLayout();drag=null;}if(pan){pan=null;canvas.classList.remove('panning');}$('#canvas-hint').classList.add('hidden');};
canvas.addEventListener('pointerup',endPointer);canvas.addEventListener('pointercancel',endPointer);
function saveLayout(){if(narrow())return;try{localStorage.setItem('flow-canvas-layout',JSON.stringify(Object.fromEntries(nodes().map(n=>[n.id,{l:n.offsetLeft,t:n.offsetTop,w:n.offsetWidth,h:n.offsetHeight}]))));}catch{}}
function loadLayout(){try{const saved=JSON.parse(localStorage.getItem('flow-canvas-layout')||'null');if(!saved)return false;for(const n of nodes()){const s=saved[n.id];if(!s)continue;n.style.left=s.l+'px';n.style.top=s.t+'px';n.style.width=s.w+'px';n.style.height=s.h+'px';}return true;}catch{return false;}}
new ResizeObserver(()=>{drawEdges();}).observe(world);nodes().forEach(n=>new ResizeObserver(()=>drawEdges()).observe(n));
const labels={a:'',b:''};
function wire(from,to,label,live){const vertical=to.offsetTop>from.offsetTop+from.offsetHeight-20&&to.offsetLeft<from.offsetLeft+from.offsetWidth-40;let x1,y1,x2,y2,d;if(vertical){x1=from.offsetLeft+from.offsetWidth/2;y1=from.offsetTop+from.offsetHeight;x2=to.offsetLeft+to.offsetWidth/2;y2=to.offsetTop;const dy=Math.max(30,(y2-y1)/2);d=`M${x1} ${y1} C${x1} ${y1+dy}, ${x2} ${y2-dy}, ${x2} ${y2}`;}else{x1=from.offsetLeft+from.offsetWidth;y1=from.offsetTop+Math.min(60,from.offsetHeight/2);x2=to.offsetLeft;y2=to.offsetTop+Math.min(60,to.offsetHeight/2);const dx=Math.max(40,(x2-x1)/2);d=`M${x1} ${y1} C${x1+dx} ${y1}, ${x2-dx} ${y2}, ${x2} ${y2}`;}const mx=(x1+x2)/2,my=vertical?(y1+y2)/2:(y1+y2)/2-14;const w=Math.max(40,label.length*6.8+16);
 return `<path class="wire sketch" d="${d}" transform="translate(1.5,2)"/><path class="wire ${live?'live':''}" d="${d}"/>${label?`<g class="edge-label"><rect x="${mx-w/2}" y="${my-10}" width="${w}" height="20" rx="4"/><text x="${mx}" y="${my+4}" text-anchor="middle">${esc(label)}</text></g>`:''}`;}
function drawEdges(){const [f,q,o]=nodes();const live=isStream()?Boolean(streamActive()):st.cap.busy;edgeLayer.innerHTML=wire(f,q,labels.a,live)+wire(q,o,labels.b,live&&(isStream()||false));}

// ---- mode -------------------------------------------------------------------------------------
function sqlKey(){return 'flow-canvas-sql-'+st.mode;}
function setMode(mode){
 st.mode=mode;const stream=mode==='stream';
 $('#mode-capture').classList.toggle('active',!stream);$('#mode-capture').setAttribute('aria-pressed',String(!stream));$('#mode-continuous').classList.toggle('active',stream);$('#mode-continuous').setAttribute('aria-pressed',String(stream));
 $('#capture-limits').hidden=stream;$('#stream-limits').hidden=!stream;$('#act-filter').hidden=!stream;
 $('#act-primary').textContent=stream?'start streaming':'capture';$('#act-run').textContent=stream?'apply sql':'run';$('#auto-text').textContent=stream?'apply as I type':'repeat';
 $('#filter-badge').textContent=stream?'kafka / live job':'kafka / snapshot';$('#feed-caption').textContent=stream?'input / up to 30 recent events':'input / captured events';
 $('#presets').innerHTML=`<span class="presets-label">examples</span>`+Object.entries(presets[mode]).map(([k,[label]])=>`<button class="preset" data-preset="${k}">${esc(label)}</button>`).join('');
 let sql;try{sql=localStorage.getItem(sqlKey());}catch{}$('#sql').value=sql||presets[mode].enrich[1];editor.refresh();
 $('#export-input').textContent=stream?'export sample':'export input';
 if(stream){clearTimeout(st.cap.timer);st.str.hydrated=false;refreshStream();}else{st.cap.auto=false;$('#auto').checked=false;$('#out-error').hidden=true;$('#f-status').textContent='';$('#counters').hidden=true;$('#q-status').textContent='';labels.a=labels.b='';}
 renderFeed();renderOut();controls();drawEdges();
}
$('#mode-capture').onclick=()=>setMode('capture');$('#mode-continuous').onclick=()=>setMode('stream');
$('#presets').addEventListener('click',e=>{const b=e.target.closest('[data-preset]');if(!b)return;$('#sql').value=presets[st.mode][b.dataset.preset][1];editor.refresh();onSqlEdited();document.querySelectorAll('#presets .preset').forEach(p=>p.classList.toggle('active',p===b));});
function onSqlEdited(){try{localStorage.setItem(sqlKey(),$('#sql').value);}catch{}if(isStream()){st.str.dirty=true;clearTimeout(st.str.timer);if($('#auto').checked&&streamActive())st.str.timer=setTimeout(applySQL,1500);}else if(st.cap.result){$('#out-caption').textContent='query changed. Press run to update';}}
$('#sql').addEventListener('input',()=>{document.querySelectorAll('#presets .preset').forEach(p=>p.classList.remove('active'));onSqlEdited();});
$('#sql').addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&e.key==='Enter'){e.preventDefault();$('#act-run').click();}});
$('#auto').onchange=()=>{if(isStream()){if($('#auto').checked&&st.str.dirty)onSqlEdited();}else{st.cap.auto=$('#auto').checked;clearTimeout(st.cap.timer);if(st.cap.auto&&!st.cap.busy)runBatch();}};
function controls(){
 const stream=isStream(),on=streamActive(),busy=stream?st.str.busy:st.cap.busy;
 $('#act-primary').disabled=busy||(stream&&on);$('#act-primary').textContent=stream?(on?'streaming':busy?'starting…':'start streaming'):(busy?'capturing…':'capture');
 $('#act-stop').disabled=stream?(busy||!on):!st.cap.busy;$('#act-stop').classList.toggle('is-active',stream?Boolean(on&&!busy):st.cap.busy);
 $('#act-filter').disabled=busy||!on;
 $('#act-run').disabled=stream?(busy||!on||['applying','starting'].includes(st.str.current?.phase)):(st.cap.busy||!st.cap.captureId);
 $('#act-run').title=stream?(on?'Apply the SQL to the running job (Ctrl+Enter)':'Start streaming first'):(st.cap.captureId?'Run the SQL on the captured events (Ctrl+Enter)':'Capture events first');
 document.querySelectorAll('#stream-limits input,#stream-limits select').forEach(el=>el.disabled=stream&&(busy||on));
 $('#export-input').disabled=stream?!st.str.current?.input?.length:!st.cap.captureId;
}
// ---- filter node: capture -----------------------------------------------------------------------
const short=n=>n>=1e6?(n/1e6).toLocaleString('en-US')+' M':n>=1e3?(n/1e3).toLocaleString('en-US')+' k':String(n);
function limitsSummary(){const lookback=Number($('#capture-lookback').value);$('#capture-limits-summary').textContent=[$('#stream-seconds').selectedOptions[0].textContent,lookback?'from '+$('#capture-lookback').selectedOptions[0].textContent:'from now',fmt(Number($('#capture-max-rows').value))+' events',$('#capture-max-bytes').selectedOptions[0].textContent].join(' / ');
 const sec=Number($('#budget-seconds').value),bytes=Number($('#budget-bytes').value);$('#stream-limits-summary').textContent=`${sec>=3600?sec/3600+' h':sec/60+' min'} / ${short(Number($('#budget-matched').value))} matches / ${short(Number($('#budget-scanned').value))} read / ${bytes>=1073741824?bytes/1073741824+' GiB':bytes/1048576+' MiB'} / ${short(Number($('#budget-keys').value))} keys`;}
document.querySelectorAll('.limits input,.limits select').forEach(el=>el.addEventListener('change',limitsSummary));limitsSummary();
for(const id of ['f-env','f-service','f-resource','f-where'])$('#'+id).addEventListener('input',()=>{if(isStream())st.str.filterDirty=true;else{st.cap.captureId=null;$('#f-status').textContent='Filter changed. Capture again before running SQL.';controls();renderOut();}});
async function capture(){
 if(st.cap.busy)return;if(!(await checkWhere())){$('#f-status').textContent='Fix the condition, then capture.';return;}
 st.cap.busy=true;st.cap.captureId=null;st.cap.rows=[];controls();$('#counters').hidden=false;$('#counters').innerHTML='';renderFeed();
 $('#f-status').textContent='Starting the capture job in Flink…';labels.a='capturing';drawEdges();
 try{
  const lookback=Number($('#capture-lookback').value);
  const started=await api('/api/stream/start',{...filterBody(),seconds:Number($('#stream-seconds').value),source:'otlp',max_rows:Number($('#capture-max-rows').value),max_bytes:Number($('#capture-max-bytes').value),lookback_seconds:lookback});
  st.cap.streamId=started.id;
  for(;;){
   const c=await api('/api/stream/'+st.cap.streamId);st.cap.rows=c.rows;renderFeed();
   $('#counters').innerHTML=`<span>scanned<strong>${fmt(c.scanned)}</strong></span><span>matched<strong>${fmt(c.matched)}</strong></span><span>kept<strong>${c.captured} / ${c.max_rows}</strong></span><span>left out<strong>${fmt(c.omitted)}</strong></span><progress max="100" value="${Math.min(100,100*c.scanned/c.event_budget)}"></progress>`;
   labels.a=`${fmt(c.captured)} events`;drawEdges();
   $('#f-status').textContent=c.phase==='starting'?'Starting capture…':c.phase==='stopping'?'Stopping capture…':`Capturing / ${fmt(c.captured)} events kept / ${c.filter}`;
   if(c.phase==='failed')throw new Error((c.error||'The capture job failed.')+' Try again.');
   if(['completed','stopped'].includes(c.phase)){st.cap.captureId=c.capture_id;const reason={max_rows:'event limit',max_bytes:'data limit',time_limit:'duration reached',user:'stopped by you',deadline:'time limit'};$('#f-status').textContent=c.captured?`Capture ${c.phase==='stopped'?'stopped':'complete'} / ${fmt(c.captured)} events / ${(c.elapsed_ms/1000).toFixed(1)} s / ${reason[c.reason]||c.reason}${lookback?` / from ${lookback} s ago`:''} / ${c.filter} / valid for 5 min`:`No events matched ${c.filter}. Widen the filter or start from earlier, then capture again.`;break;}
   await new Promise(r=>setTimeout(r,1000));
  }
 }catch(e){$('#f-status').textContent=e.message;labels.a='';}
 finally{st.cap.busy=false;st.cap.streamId=null;controls();renderFeed();renderOut();drawEdges();if(st.cap.captureId&&st.cap.auto)runBatch();}
}
async function stopCapture(){if(!st.cap.streamId)return;$('#act-stop').disabled=true;try{await api('/api/stream/'+st.cap.streamId+'/stop',{});}catch(e){$('#f-status').textContent=e.message;}}
async function runBatch(){
 if(st.cap.busy||!st.cap.captureId)return;clearTimeout(st.cap.timer);const sql=$('#sql').value;st.cap.batch++;const batch=st.cap.batch;
 $('#act-run').disabled=true;$('#act-run').textContent='running…';$('#out-error').hidden=true;labels.b='running';drawEdges();
 try{const result=await api('/api/run',{sql,capture_id:st.cap.captureId});
  st.cap.previous=st.cap.result&&st.cap.result.columns.join()===result.columns.join()?new Map(st.cap.result.rows.map(r=>[rowKey(result.columns,r),r])):null;
  st.cap.result=result;remember('capture',sql);renderOut();$('#out-caption').textContent=`run #${batch} / ${result.output_count} row(s) / ${(result.elapsed_ms/1000).toFixed(2)} s${result.truncated?' / first 200 shown':''}`;labels.b=`${fmt(result.output_count)} rows / ${(result.elapsed_ms/1000).toFixed(2)} s`;$('#plan-button').disabled=false;$('#download').disabled=false;$('#q-status').textContent=`job ${result.job_id.slice(0,12)} / ${result.input_count} events in`;
 }catch(e){$('#out-error').hidden=false;$('#out-error').textContent=e.message;st.cap.auto=false;$('#auto').checked=false;labels.b='error';if(/expired|replaced/i.test(e.message)){st.cap.captureId=null;}}
 finally{$('#act-run').textContent='run';controls();drawEdges();if(st.cap.auto)st.cap.timer=setTimeout(runBatch,5000);}
}
// ---- filter node: stream ------------------------------------------------------------------------
async function streamAction(path,body){if(st.str.busy)return false;st.str.busy=true;st.str.epoch++;controls();try{st.str.current=await api('/api/continuous'+path,body);$('#out-error').hidden=true;renderStream();return true;}catch(e){$('#out-error').hidden=false;$('#out-error').textContent=e.message;return false;}finally{st.str.busy=false;controls();}}
async function startStream(){if(!(await checkWhere())){$('#f-status').textContent='Fix the condition, then start.';return;}st.str.previousRows=null;st.str.rates={incoming:[],read:[]};if(await streamAction('/start',{...filterBody(),sql:$('#sql').value,budget:{max_matched:Number($('#budget-matched').value),max_scanned:Number($('#budget-scanned').value),max_bytes:Number($('#budget-bytes').value),seconds:Number($('#budget-seconds').value),max_replay_events:Number($('#budget-replay').value),max_state_keys:Number($('#budget-keys').value)}})){st.str.dirty=false;st.str.hydrated=true;remember('stream',$('#sql').value);}}
async function applySQL(){clearTimeout(st.str.timer);if(!streamActive())return;if(st.str.busy||['starting','applying'].includes(st.str.current.phase)){st.str.timer=setTimeout(applySQL,1500);return;}const sent=$('#sql').value;if(await streamAction('/sql',{sql:sent})){st.str.dirty=$('#sql').value!==sent;st.str.previousRows=null;remember('stream',sent);}}
async function applyFilter(){if(!(await checkWhere()))return;streamAction('/filter',filterBody());}
async function refreshStream(){if(!isStream()||st.str.busy)return;try{const epoch=st.str.epoch,next=await api('/api/continuous');if(st.str.busy||epoch!==st.str.epoch||!isStream())return;st.str.current=next;
 if(!st.str.hydrated&&streamActive()){if(!st.str.dirty){$('#sql').value=next.requested_sql;editor.refresh();}if(!st.str.filterDirty){$('#f-env').value=next.env;$('#f-service').value=next.service;$('#f-resource').value=next.resource||'';$('#f-where').value=next.where||'';}for(const [field,key] of [['matched','max_matched'],['scanned','max_scanned'],['bytes','max_bytes'],['seconds','seconds'],['replay','max_replay_events'],['keys','max_state_keys']]){if(next.budget){const el=$('#budget-'+field),value=String(next.budget[key]);if(el.tagName==='SELECT'&&![...el.options].some(o=>o.value===value))el.add(new Option(value,value));el.value=value;}}limitsSummary();st.str.hydrated=true;}
 if(streamActive()&&!st.str.dirty&&next.requested_sql&&$('#sql').value!==next.requested_sql){$('#sql').value=next.requested_sql;editor.refresh();}
 renderStream();}catch(e){$('#out-error').hidden=false;$('#out-error').textContent=e.message;}}
setInterval(refreshStream,1000);
function renderStream(){const c=st.str.current;controls();if(!c||c.phase==='idle'){$('#f-status').textContent='No live session. Press start streaming.';$('#counters').hidden=true;labels.a=labels.b='';renderFeed();renderOut();drawEdges();return;}
 const limits={max_matched:'matches',max_scanned:'events read',max_bytes:'bytes read',seconds:'duration',max_state_keys:'group keys',max_state_key_bytes:'key bytes'};
 const phases={starting:'starting',replaying:'replaying from kafka',applying:'applying sql / new job',running:'running',stopping:'stopping',stopped:'session stopped. Press start streaming for a new one',failed:'session failed',limited:'limit reached',limiting:'stopping at limit'};
 $('#f-status').textContent=`${phases[c.phase]||c.phase} / sql v${c.version}${c.requested_version!==c.version?' / v'+c.requested_version+' pending':''} / filter v${c.filter_version}${c.requested_filter_version!==c.filter_version?' / v'+c.requested_filter_version+' pending':''} / ${c.filter}${c.limit_reason?` / ${limits[c.limit_reason]||c.limit_reason} limit reached, partial preview. Start a new session to continue`:''}${c.phase==='failed'?'. Start streaming again':''}`;
 const p=c.progress||{},live=p.available&&p.active;if(live){st.str.rates.incoming.push(p.incoming_positions_per_second);st.str.rates.read.push(p.read_events_per_second);if(st.str.rates.incoming.length>60){st.str.rates.incoming.shift();st.str.rates.read.shift();}}
 $('#counters').hidden=false;$('#counters').innerHTML=`<span title="Kafka offsets per second">incoming<strong>${live?fmt(p.incoming_positions_per_second)+'/s':'n/a'}</strong>${live?sparkline(st.str.rates.incoming):''}</span><span title="Events read by the filter per second">read<strong>${live?fmt(p.read_events_per_second)+'/s':'n/a'}</strong>${live?sparkline(st.str.rates.read):''}</span><span title="Kafka positions not read yet">backlog<strong>${p.available?fmt(p.backlog_positions)+' pos.':'n/a'}</strong></span><span title="Time between Kafka write and filter read">delay<strong>${live&&p.last_read_at&&Date.now()-p.last_read_at<5000?fmt(p.last_read_delay_ms)+' ms':'n/a'}</strong></span><span title="Events admitted into the SQL">in query<strong>${fmt(c.matched)}</strong></span>`;
 $('#guard-summary').textContent=c.query_guard?.stateful?`${fmt(c.query_guard.key_combinations)} / ${fmt(c.budget.max_state_keys)} keys`:'';
 $('#q-status').textContent=c.job_id?`job ${c.job_id.slice(0,12)} / sql v${c.version} / ${phases[c.phase]||c.phase}`:'starting job…';
 labels.a=`${fmt(c.matched)} in query`;labels.b=`${fmt(c.rows.length)} rows`;
 renderFeed();renderOut();drawEdges();if(c.error){$('#out-error').hidden=false;$('#out-error').textContent=c.error;}}
// ---- rendering ----------------------------------------------------------------------------------
const empty=text=>`<div class="empty">${text}</div>`;
function renderFeed(){const rows=isStream()?[...(st.str.current?.input||[])].reverse():st.cap.rows.slice(0,64);$('#feed').innerHTML=rows.length?rows.map((r,i)=>eventCard(r,`data-event="${i}"`)).join(''):empty(isStream()?(streamActive()?'Waiting for events that match the filter.':'Press start streaming to process events live.'):st.cap.busy?'Waiting for events that match the filter.':'No events yet. Press capture to grab a slice of the stream.');$('#feed').dataset.rows=JSON.stringify(rows.slice(0,64).length);$('#feed')._rows=rows;}
$('#feed').addEventListener('click',e=>{const b=e.target.closest('[data-event]');if(b&&$('#feed')._rows)showDialog('input event',`<pre>${esc(JSON.stringify($('#feed')._rows[+b.dataset.event],null,2))}</pre>`);});
function renderOut(){
 if(isStream()){const c=st.str.current;if(!c||!c.rows||(c.phase==='idle'&&!c.rows.length)){$('#out').innerHTML=empty('Start streaming to see live results.');$('#out-chart').innerHTML='';$('#out-badge').textContent='0 rows';$('#out-caption').textContent='not running';return;}
  const key=c.columns.join();const previous=st.str.previousRows&&st.str.previousColumns===key?st.str.previousRows:null;
  $('#out-badge').textContent=`${fmt(c.rows.length)} rows${c.preview_evictions?' / partial':''}`;$('#out-caption').textContent=c.preview_evictions?`partial preview / ${c.preview_evictions} rows left the view`:`up to 200 rows / ${streamActive()?'live':'last results'} / active ${Math.floor((c.sql_elapsed_ms||0)/1000)} s`;
  $('#out-chart').innerHTML=c.rows.length&&st.view==='table'?windowChart(c.columns,c.rows):'';
  $('#out').innerHTML=!c.rows.length?empty(streamActive()?'Waiting for output. Windows close as event time moves on.':'No output from this session. Start streaming again.'):st.view==='json'?`<pre>${esc(JSON.stringify(c.rows,null,2))}</pre>`:table(c.columns,c.rows,{previous,rowAttr:(row,i)=>`data-output="${i}" tabindex="0"`});
  st.str.previousRows=new Map(c.rows.map(r=>[rowKey(c.columns,r),r]));st.str.previousColumns=key;$('#download').disabled=false;$('#plan-button').disabled=!c.plan;return;}
 const r=st.cap.result;if(!r){$('#out').innerHTML=empty(st.cap.captureId?'Captured. Press run to see the output.':'Capture a slice of the stream, then run SQL on it.');$('#out-chart').innerHTML='';$('#out-badge').textContent='0 rows';return;}
 $('#out-badge').textContent=`${fmt(r.output_count)} rows`;$('#out-chart').innerHTML='';
 $('#out').innerHTML=!r.rows.length?empty('No rows. The query ran, but nothing matched.'):st.view==='json'?`<pre>${esc(JSON.stringify(r.rows,null,2))}</pre>`:table(r.columns,r.rows,{derived:k=>!(k in schema),previous:st.cap.previous,rowAttr:(row,i)=>`data-output="${i}" tabindex="0"`});
}
$('#table-view').onclick=()=>setView('table');$('#json-view').onclick=()=>setView('json');
function setView(v){st.view=v;for(const k of ['table','json']){$(`#${k}-view`).classList.toggle('active',k===v);$(`#${k}-view`).setAttribute('aria-pressed',String(k===v));}renderOut();}
async function drill(i){
 if(isStream()){const c=st.str.current;const row=c?.rows[i];if(!row)return;showDialog('source of this row','<p>looking up the events behind this row…</p>');
  try{const n=await api('/api/continuous/samples',{row});const out=`<p>flink output / sql v${esc(n.version)}</p><pre>${esc(JSON.stringify(row,null,2))}</pre>`;
   if(n.mode==='event')showDialog('source of this row',n.available?`<p>source event (event_id ${esc(row.event_id)})</p><pre>${esc(JSON.stringify(n.event,null,2))}</pre>${out}`:`<p class="dialog-error">${esc(n.reason)}</p>${out}`);
   else showDialog('events in this group',n.available?`<p>${fmt(n.seen)} event(s) admitted for key <code>${esc(JSON.stringify(n.key))}</code> in this sql version. Showing the ${n.samples.length} most recent (limit ${n.limit}).</p>${n.samples.map(s=>`<pre>${esc(JSON.stringify(s,null,2))}</pre>`).join('')}${out}`:`<p class="dialog-error">${esc(n.reason)}</p>${out}`);}
  catch(e){showDialog('source of this row',`<p class="dialog-error">${esc(e.message)}</p>`);}return;}
 const r=st.cap.result;const row=r?.rows[i];if(!row)return;const original=st.cap.rows.find(x=>x.event_id===row.event_id);
 showDialog('before and after',`${original?'<p>input with the same event_id</p><pre>'+esc(JSON.stringify(original,null,2))+'</pre>':'<p>Aggregated row or no event_id. Add <code>event_id</code> to the SELECT to trace rows back to their input.</p>'}<p>flink output</p><pre>${esc(JSON.stringify(row,null,2))}</pre>`);
}
$('#out').addEventListener('click',e=>{const tr=e.target.closest('[data-output]');if(tr)drill(+tr.dataset.output);});
$('#out').addEventListener('keydown',e=>{const tr=e.target.closest('[data-output]');if(tr&&(e.key==='Enter'||e.key===' ')){e.preventDefault();drill(+tr.dataset.output);}});
// ---- buttons ------------------------------------------------------------------------------------
$('#act-primary').onclick=()=>isStream()?startStream():capture();
$('#act-stop').onclick=()=>isStream()?streamAction('/stop',{}):stopCapture();
$('#act-filter').onclick=applyFilter;
$('#act-run').onclick=()=>isStream()?applySQL():runBatch();
$('#download').onclick=()=>{if(isStream()){const c=st.str.current;if(c)download(`flow-stream-v${c.version}.json`,{version:c.version,filter:c.filter,sql:c.sql,preview_only:true,columns:c.columns,rows:c.rows});}else if(st.cap.result)download(`flow-output-${st.cap.batch}.json`,st.cap.result.rows);};
$('#export-input').onclick=async()=>{if(isStream()){const c=st.str.current;if(c)download('flow-stream-input-sample.json',{filter:c.filter,sample_only:true,rows:c.input});return;}if(!st.cap.captureId)return;try{const n=await api('/api/capture/export?capture_id='+encodeURIComponent(st.cap.captureId));download(`flow-capture-${st.cap.captureId.slice(0,8)}.json`,n);}catch(e){$('#f-status').textContent=e.message;}};
$('#plan-button').onclick=()=>{const plan=isStream()?st.str.current?.plan:st.cap.result?.plan;if(plan)showDialog('flink plan',`<pre>${esc(plan)}</pre>`);};
$('#schema-button').onclick=()=>showDialog('input table / telemetry',schemaDialog(isStream()?streamSchema:{}));
$('#attributes-button').onclick=()=>{const rows=isStream()?(st.str.current?.input||[]):st.cap.rows;const keys=rows.length?keysFrom(rows):(ingest?.attribute_keys||{});showDialog('attributes seen',attributesDialog(keys,rows.length>0));};
$('#history-button').onclick=()=>{$('#dialog').dataset.kind=isStream()?'stream':'capture';showDialog('query history',historyDialog(isStream()?'stream':'capture'));};
$('#dialog-content').addEventListener('click',e=>{const ins=e.target.closest('[data-insert]');if(ins){insertAtCursor($('#sql'),ins.dataset.insert);$('#dialog').close();return;}const attr=e.target.closest('[data-attr]');if(attr){insertAtCursor($('#sql'),jsonValue(attr.dataset.attr));$('#dialog').close();return;}const h=e.target.closest('[data-history]');if(h){const kind=$('#dialog').dataset.kind;const entry=(JSON.parse(localStorage.getItem('flow-history-'+kind)||'[]'))[+h.dataset.history];if(entry){$('#sql').value=entry.sql;editor.refresh();onSqlEdited();}$('#dialog').close();}});
$('#f-where-help').onclick=e=>{e.preventDefault();showDialog('filter condition',`<pre>${esc(whereHelp)}</pre>`);};
$('#share-link').onclick=async()=>{const p=new URLSearchParams();for(const [k,v] of Object.entries({m:isStream()?'stream':'capture',env:$('#f-env').value,svc:$('#f-service').value,res:$('#f-resource').value,w:$('#f-where').value,sql:$('#sql').value}))if(v)p.set(k,v);const url=new URL('canvas#'+p.toString(),location.href).href;try{await clipboard(url);$('#share-link').textContent='link copied';}catch{showDialog('link to this investigation',`<pre>${esc(url)}</pre>`);}setTimeout(()=>$('#share-link').textContent='copy link',1800);};
// ---- ingest + boot --------------------------------------------------------------------------------
let ingest;
async function refreshIngest(){try{const r=await fetch('/api/ingest/status');if(!r.ok)throw new Error();ingest=await r.json();const active=ingest.resources.filter(r=>Date.now()-r.last_seen_ms<10000);$('#ingest-status').textContent=`${active.length} active resources / ${fmt(ingest.received)} events received / spans ${fmt(ingest.signals.span||0)} / logs ${fmt(ingest.signals.log||0)} / metrics ${fmt(ingest.signals.metric||0)}${Date.now()-ingest.last_received_ms>10000?' / no recent input':''}`;
 $('#service-options').innerHTML=[...new Set(ingest.resources.map(r=>r.service))].sort().map(s=>`<option value="${esc(s)}">`).join('');$('#env-options').innerHTML=[...new Set(ingest.resources.map(r=>r.env))].sort().map(s=>`<option value="${esc(s)}">`).join('');}catch{$('#ingest-status').textContent='OTLP input unavailable';}}
refreshIngest();setInterval(refreshIngest,3000);
// Health: a loading state while the first check is pending, a clear error (with retry) if it fails.
let healthy=false,healthTimer;
function setHealth(state,detail){const banner=$('#boot-banner');banner.dataset.state=state;$('#engine-pill').dataset.state=state;
 if(state==='ok'){banner.hidden=true;$('#engine-label').textContent='Flink';$('#version').hidden=false;$('#version').textContent=detail;$('#health-dot').classList.add('ready');$('#engine-pill').title='Flink engine ready';return;}
 banner.hidden=false;$('#health-dot').classList.remove('ready');$('#version').hidden=true;
 if(state==='loading'){$('#boot-text').textContent='Connecting to the Flink engine…';$('#engine-label').textContent='connecting';$('#boot-retry').hidden=true;}
 else{$('#boot-text').textContent=UNAVAILABLE;$('#engine-label').textContent='unavailable';$('#engine-pill').title=UNAVAILABLE;$('#boot-retry').hidden=false;}}
async function checkHealth(){clearTimeout(healthTimer);try{const ctl=new AbortController();const t=setTimeout(()=>ctl.abort(),10000);const r=await fetch('/api/health',{signal:ctl.signal});clearTimeout(t);if(!r.ok)throw new Error();const h=await r.json();healthy=true;setHealth('ok',h.version||'');healthTimer=setTimeout(checkHealth,30000);}catch{healthy=false;setHealth('error');healthTimer=setTimeout(checkHealth,5000);}}
$('#boot-retry').onclick=()=>location.reload();
setHealth('loading');checkHealth();
try{localStorage.setItem('flow-view','canvas');}catch{}
const hash=readHash();if(location.hash.length>1)try{history.replaceState(null,'',location.pathname);}catch{}
setMode(hash.m==='stream'?'stream':'capture');
if(hash.env!=null)$('#f-env').value=hash.env;if(hash.svc!=null)$('#f-service').value=hash.svc;if(hash.res!=null)$('#f-resource').value=hash.res;if(hash.w!=null)$('#f-where').value=hash.w;if(hash.sql){$('#sql').value=hash.sql;editor.refresh();}
function defaultLayout(){const w=canvas.clientWidth,h=canvas.clientHeight;const gap=110;const col=Math.max(320,Math.floor((w-80-2*gap)/3));nodes().forEach((n,i)=>{n.style.width=col+'px';n.style.height=Math.max(420,h-140)+'px';n.style.left=(40+i*(col+gap))+'px';n.style.top='60px';});}
if(!narrow()&&!loadLayout())defaultLayout();
let laidOut=!narrow();
function onLayoutChange(){document.body.classList.toggle('narrow',narrow());if(!narrow()){if(!laidOut){if(!loadLayout())defaultLayout();laidOut=true;}requestAnimationFrame(fit);}else applyView();}
narrowQuery.addEventListener('change',onLayoutChange);onLayoutChange();
$('#zoom-reset').addEventListener('dblclick',()=>{if(narrow())return;defaultLayout();saveLayout();fit();});
window.addEventListener('resize',drawEdges);
