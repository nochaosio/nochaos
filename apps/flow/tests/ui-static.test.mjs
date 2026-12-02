// Static checks on the lab UI sources: English only, no decorative separators. No server needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {join,extname} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));
const pub=join(root,'public');
const files=readdirSync(pub).filter(f=>statSync(join(pub,f)).isFile()&&['.html','.js','.css','.md'].includes(extname(f)));
const read=f=>readFileSync(join(pub,f),'utf8');
// style.css embeds the JetBrains Mono fonts as base64; data URIs are not text.
const text=f=>read(f).replace(/url\(data:[^)]*\)/g,'');
const javaDir=join(root,'src/main/java/io/nochaos/flow');
const java=readdirSync(javaDir).filter(f=>f.endsWith('.java')).map(f=>[f,readFileSync(join(javaDir,f),'utf8')]);

// Common Portuguese words of the old UI. Word boundaries keep English words ("consultant") out.
const PORTUGUESE=/(?<![\p{L}])(recorte|contínuo|capturar|capturando|executar|executando|encerrar|processamento|nenhum|nenhuma|aguardando|histórico|atributos|consulta|captura|entrada|saída|sessão|eventos|linhas|filtro|condição|limites|janela|orçamento|correspondências|recursos|indisponível|Origem não)(?![\p{L}])/iu;

test('the public sources are found',()=>{
  for(const f of ['canvas.html','canvas.js','canvas.css','index.html','app.js','continuous.js','ui.js','style.css','docs.html','docs.js','docs.md'])assert.ok(files.includes(f),f);
});

test('no middle dot anywhere in the UI sources',()=>{
  for(const f of files)assert.equal(text(f).includes('·'),false,`${f} contains a middle dot`);
});

test('no decorative arrows or em dashes in the UI sources',()=>{
  for(const f of files)assert.equal(/[→—]/.test(text(f)),false,`${f} contains an arrow or em dash`);
});

test('every page declares English',()=>{
  for(const f of files.filter(f=>f.endsWith('.html')))assert.match(read(f),/<html lang="en">/,f);
});

test('no Portuguese words left in pages, scripts, styles or the guide',()=>{
  for(const f of files){const m=PORTUGUESE.exec(text(f));assert.equal(m,null,`${f}: "${m?.[0]}"`);}
});

test('numbers use the English locale',()=>{
  for(const f of files.filter(f=>f.endsWith('.js')))assert.equal(text(f).includes('pt-BR'),false,f);
});

test('Java error messages are in English',()=>{
  const phrases=/Origem não permitida|Motor ocupado|Motor indisponível|Condição inválida|Use uma consulta|Captura expirada|Inicie uma sessão|Encerre a sessão|JSON inválido|Rota não encontrada|Limite de \d+ KiB/;
  for(const [f,src] of java){const m=phrases.exec(src);assert.equal(m,null,`${f}: "${m?.[0]}"`);}
  for(const [f,src] of java){const m=/"[^"\n]*[à-úÀ-Ú][^"\n]*"/.exec(src);assert.equal(m,null,`${f}: accented string ${m?.[0]}`);}
});

test('the canvas has a first-run empty state and an unavailable state',()=>{
  assert.match(read('canvas.html'),/Capture a slice of the stream, then run SQL on it\./);
  assert.match(read('ui.js'),/Telemetry flow is starting or unavailable\. Reload in a minute\./);
  assert.match(read('ui.js'),/The engine is busy with another run\. Wait a few seconds and try again\./);
});
