import test from 'node:test';
import assert from 'node:assert/strict';
const base=process.env.POC_URL||'http://127.0.0.1:18787';
async function post(path,body){const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
test('hot debug: required filter, limits, snapshot and refinement',async()=>{
 assert.equal((await post('/api/capture',{})).status,400);
 const broad=await post('/api/capture',{env:'prod'});assert.equal(broad.status,200,JSON.stringify(broad.body));assert.equal(broad.body.scanned,500);assert.equal(broad.body.matched,400);assert.equal(broad.body.captured,64);assert.equal(broad.body.omitted,336);
 assert.ok(broad.body.rows.every(r=>r.environment==='prod'));
 const query=await post('/api/run',{capture_id:broad.body.capture_id,sql:'SELECT COUNT(*) AS n FROM telemetry'});assert.equal(query.status,200,JSON.stringify(query.body));assert.equal(query.body.rows[0].n,64);
 const narrow=await post('/api/capture',{env:'prod','service.name':'payments'});assert.equal(narrow.status,200);assert.equal(narrow.body.matched,100);assert.ok(narrow.body.rows.every(r=>r.service==='payments'));
 assert.equal((await post('/api/run',{capture_id:broad.body.capture_id,sql:'SELECT * FROM telemetry'})).status,400);
 const byResource=await post('/api/capture',{resource:'route=/ord*, method=POST'});assert.equal(byResource.status,200,JSON.stringify(byResource.body));
 const sameWhere=await post('/api/capture',{where:"attributes.route LIKE '/ord%' AND attributes.method = 'POST'"});assert.equal(byResource.body.matched,sameWhere.body.matched);assert.ok(byResource.body.matched>0);assert.match(byResource.body.filter,/^resource\{/);
 assert.equal((await post('/api/capture',{resource:'nokey'})).status,400);
 const escaped=await post('/api/capture',{env:"prod' OR 1=1 --"});assert.equal(escaped.status,200);assert.equal(escaped.body.matched,0);
});
