import {wordmarkRuns} from './wordmark.js';
// Served behind a path prefix (the nochaos portal proxies /flow-lab/): every absolute
// request is resolved against this module's own location.
const BASE=new URL('./',import.meta.url).pathname;
const fetch=(input,init)=>globalThis.fetch(typeof input==='string'&&input.startsWith('/')?BASE+input.slice(1):input,init);

const {runs,width,height}=wordmarkRuns('nochaos');
document.querySelector('.wordmark').innerHTML=`<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="nochaos">${runs.map(r=>`<rect x="${r.x}" y="${r.y}" width="${r.w}" height="1"/>`).join('')}</svg><span>/</span><strong>flow</strong>`;
const esc=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const inline=s=>esc(s).replace(/`([^`]+)`/g,'<code>$1</code>').replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>');
const slug=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
// Deliberately small renderer for this trusted, bundled document. Raw HTML is escaped.
function render(markdown){
 const lines=markdown.split('\n'),out=[],sections=[];
 for(let i=0;i<lines.length;i++){
  const line=lines[i];if(!line.trim())continue;
  if(line.startsWith('```')){const language=line.slice(3).trim(),code=[];while(++i<lines.length&&!lines[i].startsWith('```'))code.push(lines[i]);out.push(language==='mermaid'?`<figure class="docs-diagram"><pre class="mermaid">${esc(code.join('\n'))}</pre><figcaption>From incoming telemetry to the result.</figcaption></figure>`:`<pre class="docs-code"><code>${esc(code.join('\n'))}</code></pre>`);continue;}
  const heading=/^(#{1,3}) (.+)$/.exec(line);if(heading){const level=heading[1].length,title=heading[2],id=slug(title);out.push(`<h${level} id="${id}">${inline(title)}</h${level}>`);if(level===2)sections.push({title,id});continue;}
  if(line.startsWith('|')){const table=[];while(i<lines.length&&lines[i].startsWith('|')){table.push(lines[i].split('|').slice(1,-1).map(x=>x.trim()));i++;}i--;out.push(`<div class="docs-table"><table><thead><tr>${table[0].map(c=>`<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${table.slice(2).map(row=>`<tr>${row.map(c=>`<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);continue;}
  if(line.startsWith('- ')){const items=[];while(i<lines.length&&lines[i].startsWith('- ')){items.push(`<li>${inline(lines[i].slice(2))}</li>`);i++;}i--;out.push(`<ul>${items.join('')}</ul>`);continue;}
  const paragraph=[line];while(i+1<lines.length&&lines[i+1].trim()&&!/^(#|\||- |```)/.test(lines[i+1]))paragraph.push(lines[++i]);out.push(`<p>${inline(paragraph.join(' '))}</p>`);
 }
 return {html:out.join(''),sections};
}
try{
 const response=await fetch('/docs.md');if(!response.ok)throw new Error('Could not load the guide. Reload the page in a minute.');
 const {html,sections}=render(await response.text());document.querySelector('#docs-content').innerHTML=html;document.querySelector('#docs-index').innerHTML=sections.map(({id,title})=>`<a href="#${id}">${esc(title)}</a>`).join('');
 await document.fonts.ready;
 mermaid.initialize({startOnLoad:false,securityLevel:'strict',theme:'base',fontFamily:'JetBrains Mono',themeVariables:{fontFamily:'JetBrains Mono',fontSize:'13px',primaryColor:'#202838',primaryTextColor:'#dcd7ba',primaryBorderColor:'#54546d',lineColor:'#7fb4a0',secondaryColor:'#2a2a37',tertiaryColor:'#202838',background:'#1f1f28'},flowchart:{htmlLabels:false,curve:'linear',padding:14,nodeSpacing:24,rankSpacing:32}});
 await mermaid.run({querySelector:'.mermaid'});
}catch(error){const p=document.createElement('p');p.className='docs-error';p.setAttribute('role','alert');p.textContent=error.message;document.querySelector('#docs-content').append(p);}
