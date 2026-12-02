// Shared rendering for both tabs: cards per signal, consistent timestamps, an editor with
// highlighting, tables with change tracking and proportional bars, history and permalinks.
// Served behind a path prefix (the nochaos portal proxies /flow-lab/): every absolute
// request is resolved against this module's own location.
const BASE=new URL('./',import.meta.url).pathname;
const fetch=(input,init)=>globalThis.fetch(typeof input==='string'&&input.startsWith('/')?BASE+input.slice(1):input,init);
export const BASE_PATH=BASE;
export const esc=v=>String(v??'∅').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const fmt=n=>Number(n).toLocaleString('en-US');
/** One message for every way the engine can be out of reach (502/503/504 from the portal proxy, network errors, non-JSON bodies). */
export const UNAVAILABLE='Telemetry flow is starting or unavailable. Reload in a minute.';
export const BUSY='The engine is busy with another run. Wait a few seconds and try again.';
/** Turns an HTTP status and server message into a message that says what to do next. */
export function friendlyError(status,message){if(status===429)return BUSY;if([0,502,503,504].includes(status))return UNAVAILABLE;if(!message&&status>=500)return UNAVAILABLE;return message||`Request failed (HTTP ${status}). Try again.`;}
export const $=s=>document.querySelector(s);
export const schema={event_id:'STRING',event_time:'TIMESTAMP(3) / UTC',service:'STRING',signal:'STRING: span, log, metric',metric:'STRING: operation or metric name',value:'DOUBLE',duration_ms:'DOUBLE / spans',status_code:'INT / HTTP',environment:'STRING',attributes:'STRING / JSON',trace_id:'STRING / spans and logs',span_id:'STRING / spans and logs',severity:'STRING / logs: TRACE..FATAL',span_status:'STRING / spans: OK, ERROR, UNSET',body:'STRING / logs'};
export const streamSchema={source_offset:'BIGINT / Kafka offset',filter_version:'BIGINT / filter version',source_partition:'INT / Kafka partition',event_ts:'TIMESTAMP / event clock with a 5 s watermark'};
export const whereHelp=`Condition checked on every event before the SQL, in the same job (versioned with the filter).
Columns: ${Object.keys(schema).join(', ')}. Attributes: attributes.key (e.g. attributes.http.route); resource only: resource.key (e.g. resource.k8s.namespace.name).
Operators: = != < <= > >= LIKE ILIKE REGEXP IN (...) BETWEEN a AND b IS [NOT] NULL AND OR NOT ( ).
Examples: status_code >= 500 / attributes.http.route LIKE '/v1/%' / severity IN ('ERROR','FATAL') / trace_id = '...' / body ILIKE '%timeout%'`;

export const isDev=()=>{try{if(new URLSearchParams(location.search).get('dev')==='1'){localStorage.setItem('flow-dev','1');return true;}return localStorage.getItem('flow-dev')==='1';}catch{return false;}};

// ---- time ------------------------------------------------------------------------------
const ISO=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;
export function parseTime(v){if(v==null)return null;const s=String(v);if(!ISO.test(s))return null;const d=new Date(/Z|[+-]\d{2}:\d{2}$/.test(s)?s:s+'Z');return isNaN(d)?null:d;}
const pad=(n,w=2)=>String(n).padStart(w,'0');
export function clock(d,ms=true){return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${ms?'.'+pad(d.getMilliseconds(),3):''}`;}
export function dateTime(d){return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${clock(d)}`;}
/** Local wall clock for a value when it is an ISO timestamp; the full UTC value stays in the title. */
export function timeCell(v){const d=parseTime(v);if(!d)return esc(v);return `<time datetime="${esc(v)}" title="${esc(String(v))} UTC">${clock(d,String(v).includes('.'))}</time>`;}
export function timeLabel(v){const d=parseTime(v);return d?clock(d):esc(v);}

// ---- cards -----------------------------------------------------------------------------
const num=(v,unit='')=>v==null?'':fmt(Math.round(Number(v)*100)/100)+unit;
export function eventCard(r,attrs=''){
  const signal=r.signal||'event';const a=r.attributes||{};
  let detail;
  if(signal==='log')detail=`<span class="sev sev-${esc(r.severity||'')}">${esc(r.severity||'log')}</span><span class="body" title="${esc(r.body||'')}">${esc(r.body||a.body||'no body')}</span>`;
  else if(signal==='metric')detail=`<span>${esc(r.metric)}</span><span class="duration">${num(r.value)}</span>`;
  else detail=`<span>${esc(a['http.request.method']||a.method||r.metric||'span')}</span><span>${esc(a['http.route']||a.route||(a['http.request.method']||a.method?r.metric:''))}</span><span class="duration">${r.duration_ms==null?'':num(r.duration_ms,' ms')}</span>${r.status_code!=null?`<span class="http-code ${r.status_code>=500?'bad':''}">${esc(r.status_code)}</span>`:r.span_status==='ERROR'?'<span class="http-code bad">ERROR</span>':''}`;
  return `<button class="event" ${attrs} aria-label="Inspect ${esc(r.event_id||signal)}"><div class="event-head"><strong>${esc(r.service||'unknown')}</strong><span class="sig ${esc(signal)}">${esc(signal)}</span>${r.trace_id?`<span class="trace" title="trace_id ${esc(r.trace_id)}">${esc(String(r.trace_id).slice(0,8))}</span>`:''}<time class="event-time" title="${esc(r.event_time||'')} UTC">${r.event_time?timeLabel(r.event_time):'no time'}</time></div><div class="event-data">${detail}</div></button>`;
}

// ---- tables ----------------------------------------------------------------------------
const isNumeric=v=>typeof v==='number';
/** Numeric columns that identify rather than measure: never drawn as bars or chart metrics. */
const KEYISH=new Set(['filter_version','source_partition','source_offset','status_code','event_id','trace_id','span_id']);
const measure=(columns,rows)=>columns.find(c=>!KEYISH.has(c)&&c!=='window_start'&&c!=='window_end'&&rows.some(r=>isNumeric(r[c])));
export function rowKey(columns,row){return JSON.stringify(columns.filter(c=>!isNumeric(row[c])).map(c=>row[c]));}
/** Renders a table. previous: Map(rowKey to row) to mark changed numeric cells. bars: first numeric column gets a proportional bar. */
export function table(columns,rows,{derived=()=>false,previous=null,bars=true,rowAttr=()=>''}={}){
  const barColumn=bars?measure(columns,rows):null;
  const max=barColumn?Math.max(0,...rows.map(r=>isNumeric(r[barColumn])?Math.abs(r[barColumn]):0)):0;
  const head=columns.map(c=>`<th class="${derived(c)?'derived':''}${c===barColumn?' bar-head':''}">${esc(c)}</th>`).join('');
  const body=rows.map((row,i)=>{const key=previous?rowKey(columns,row):null;const before=previous?previous.get(key):null;
    return `<tr ${rowAttr(row,i)} data-key="${esc(key??'')}">${columns.map(c=>{const v=row[c];const changed=before&&isNumeric(v)&&before[c]!==v;const cls=[derived(c)?'derived':'',changed?'updated':'',c===barColumn?'bar-cell':''].filter(Boolean).join(' ');
      const content=parseTime(v)&&typeof v==='string'?timeCell(v):isNumeric(v)?fmtNumber(v):esc(v);
      const bar=c===barColumn&&isNumeric(v)&&max>0?`<i style="width:${Math.min(100,Math.abs(v)/max*100).toFixed(1)}%"></i>`:'';
      return `<td class="${cls}" title="${esc(v)}">${bar}<span>${content}</span></td>`;}).join('')}</tr>`;}).join('');
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}
export function fmtNumber(v){if(Number.isInteger(v))return fmt(v);const a=Math.abs(v);return fmt(a>=100?Math.round(v*10)/10:a>=1?Math.round(v*100)/100:Math.round(v*1000)/1000);}

/** Bars per window when the output has window_start: one series per combination of the other text columns. */
export function windowChart(columns,rows){
  if(!columns.includes('window_start'))return '';
  const metric=measure(columns,rows);if(!metric)return '';
  const labels=columns.filter(c=>!['window_start','window_end',metric].includes(c)&&(KEYISH.has(c)||!rows.every(r=>isNumeric(r[c]))));
  const windows=[...new Set(rows.map(r=>r.window_start))].sort().slice(-30);
  const series=new Map();for(const r of rows){const name=labels.map(c=>r[c]).join(' / ')||metric;if(!series.has(name))series.set(name,new Map());series.get(name).set(r.window_start,r[metric]);}
  const names=[...series.keys()].slice(0,6);const palette=['#7fb4a0','#7e9cd8','#957fb8','#e6c384','#e46876','#dcd7ba'];
  const max=Math.max(1,...names.flatMap(n=>windows.map(w=>Math.abs(series.get(n).get(w)??0))));
  const W=600,H=64,gap=2,slot=W/Math.max(windows.length,1),bw=Math.max(1,(slot-gap)/names.length);
  let bars='';windows.forEach((w,i)=>names.forEach((n,j)=>{const v=series.get(n).get(w);if(v==null)return;const h=Math.max(1,Math.abs(v)/max*(H-14));bars+=`<rect x="${(i*slot+j*bw).toFixed(1)}" y="${(H-h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" fill="${palette[j%palette.length]}"><title>${esc(n)} / ${esc(timeLabel(w))} / ${fmtNumber(v)}</title></rect>`;}));
  const legend=names.map((n,j)=>`<span><i style="background:${palette[j%palette.length]}"></i>${esc(n)}</span>`).join('');
  const first=windows[0],last=windows[windows.length-1];
  return `<div class="window-chart"><div class="chart-meta"><span>${esc(metric)} per window / ${windows.length} window(s)${names.length<series.size?` / ${series.size-names.length} series hidden`:''}</span><span class="legend">${legend}</span></div><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(metric)} per window">${bars}</svg><div class="chart-axis"><span>${first?timeLabel(first):''}</span><span>max ${fmtNumber(max)}</span><span>${last?timeLabel(last):''}</span></div></div>`;
}
export function sparkline(values,width=90,height=18){
  const v=values.filter(x=>x!=null);if(v.length<2)return '';const max=Math.max(1,...v);const step=width/(v.length-1);
  const points=v.map((y,i)=>`${(i*step).toFixed(1)},${(height-1-(y/max)*(height-2)).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${points}" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>`;
}

// ---- editor ----------------------------------------------------------------------------
const KEYWORDS=/--[^\n]*|'(?:''|[^'])*'|\b(?:SELECT|FROM|WHERE|AS|CASE|WHEN|THEN|ELSE|END|AND|OR|NOT|IN|LIKE|BETWEEN|GROUP|BY|ORDER|LIMIT|DESC|ASC|HAVING|IS|NULL|WITH|OVER|PARTITION|TABLE|TUMBLE|DESCRIPTOR|INTERVAL|SECOND|MINUTE|HOUR|ROUND|SUM|COUNT|AVG|MIN|MAX|UPPER|LOWER|JSON_VALUE|CAST|COALESCE|P50|P95|P99|PERCENTILE|CHAR_LENGTH|SUBSTRING|CONCAT|IF|DISTINCT)\b|\b\d+(?:\.\d+)?\b/gi;
/** Highlighted editor over a textarea inside .code-area, with a line gutter. Returns {refresh}. */
export function attachEditor(textarea,highlight,lines){
  function refresh(){const text=textarea.value;let out='',at=0;for(const m of text.matchAll(KEYWORDS)){out+=esc(text.slice(at,m.index));const t=m[0];out+=`<span class="${t.startsWith('--')?'comment':t.startsWith("'")?'str':/^\d/.test(t)?'num':'kw'}">${esc(t)}</span>`;at=m.index+t.length;}
    highlight.innerHTML=out+esc(text.slice(at))+'\n';if(lines)lines.textContent=Array.from({length:text.split('\n').length},(_,i)=>i+1).join('\n');sync();}
  function sync(){highlight.scrollTop=textarea.scrollTop;highlight.scrollLeft=textarea.scrollLeft;if(lines)lines.scrollTop=textarea.scrollTop;}
  textarea.addEventListener('input',refresh);textarea.addEventListener('scroll',sync);
  textarea.addEventListener('keydown',e=>{if(e.key==='Tab'){e.preventDefault();const s=textarea.selectionStart;textarea.setRangeText('  ',s,textarea.selectionEnd,'end');textarea.dispatchEvent(new Event('input'));}});
  refresh();return {refresh};
}
export function insertAtCursor(textarea,text){const s=textarea.selectionStart??textarea.value.length,e=textarea.selectionEnd??s;textarea.setRangeText(text,s,e,'end');textarea.dispatchEvent(new Event('input'));textarea.focus();}

// ---- history and permalink -------------------------------------------------------------
export function remember(kind,sql){try{const key='flow-history-'+kind;const list=JSON.parse(localStorage.getItem(key)||'[]').filter(e=>e.sql!==sql);list.unshift({sql,at:Date.now()});localStorage.setItem(key,JSON.stringify(list.slice(0,25)));}catch{}}
export function history(kind){try{return JSON.parse(localStorage.getItem('flow-history-'+kind)||'[]');}catch{return [];}}
export function historyDialog(kind,onPick){const list=history(kind);return `<p>Queries you ran here, newest first. Stored only in this browser.</p>${list.length?`<div class="history-list">${list.map((e,i)=>`<button data-history="${i}" title="${esc(new Date(e.at).toLocaleString('en-US'))}"><time>${esc(new Date(e.at).toLocaleTimeString('en-US',{hour12:false}))}</time><code>${esc(e.sql)}</code></button>`).join('')}</div>`:'<p class="dialog-error">No queries yet. Run one and it shows up here.</p>'}`;}
export function readHash(){const p=new URLSearchParams(location.hash.replace(/^#/,''));const o={};for(const [k,v] of p)o[k]=v;return o;}
export function clipboard(text){try{return navigator.clipboard.writeText(text);}catch{return Promise.reject();}}

// ---- attribute keys and schema --------------------------------------------------------
export function schemaDialog(extra={},onInsert){
  const rows=Object.entries({...schema,...extra}).map(([k,v])=>`<tr><td><button class="text-button insert" data-insert="${esc(k)}">${esc(k)}</button></td><td>${esc(v)}</td></tr>`).join('');
  return `<p>Table <code>telemetry</code>. Click a field to insert it in the editor. Missing numbers are NULL. <code>attributes</code> is a JSON STRING: use <code>JSON_VALUE(attributes, '$.key')</code>. Aggregates: COUNT, SUM, AVG, MIN, MAX, P50, P95, P99 and PERCENTILE(x, p).</p><table><thead><tr><th>Field</th><th>Type</th></tr></thead><tbody>${rows}</tbody></table>`;
}
export function attributesDialog(keysBySignal,sample){
  const sections=Object.entries(keysBySignal).filter(([,keys])=>keys.length).map(([signal,keys])=>`<h3>${esc(signal)}</h3><div class="chips">${keys.map(k=>`<button class="chip" data-attr="${esc(k)}" title="Insert JSON_VALUE for ${esc(k)}">${esc(k)}</button>`).join('')}</div>`).join('');
  return `<p>Attribute keys seen ${sample?'in this data':'in recent ingestion'}, by signal. Click to insert <code>JSON_VALUE(attributes, '$.key')</code> in the editor. In the filter condition, use <code>attributes.key</code>.</p>${sections||'<p class="dialog-error">No attributes seen yet. Capture some events first.</p>'}`;
}
export function keysFrom(rows){const out={};for(const r of rows){const s=r.signal||'event';out[s]=out[s]||new Set();for(const k of Object.keys(r.attributes||{}))out[s].add(k);}return Object.fromEntries(Object.entries(out).map(([k,v])=>[k,[...v].sort()]));}
export const jsonValue=key=>`JSON_VALUE(attributes, '$.${key.replace(/'/g,"''")}')`;

// ---- where validation ------------------------------------------------------------------
export function whereValidator(input,hint){
  let timer;async function check(){const where=input.value.trim();if(!where){hint.textContent='';hint.classList.remove('bad');input.classList.remove('bad');return true;}
    try{const r=await fetch('/api/where/validate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({where})});const n=await r.json();
      hint.textContent=n.valid?'Valid condition':n.error;hint.classList.toggle('bad',!n.valid);input.classList.toggle('bad',!n.valid);return n.valid;}
    catch{hint.textContent='Could not check the condition right now';return true;}}
  input.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(check,350);});return check;
}
