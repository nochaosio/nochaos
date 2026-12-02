// Case matrix of the synthetic probes (qa/synthetics/README.md, "Case matrix"):
// every prober and module option against targets with known behavior (the
// probelab container, qa/synthetics/lab) and a few public ones. Each case has
// the outcome it must have: up, or down with a given error. Then the
// scheduler: probes built from the same modules, an outage of the lab
// (incidents open and close, alert fires and resolves), the plan limit and
// a burst of slow probes.
// The outage takes the lab off the Docker network (docker network disconnect).
//
//   docker run -d --name oop-dev-lab --network oop-dev_default --network-alias lab -v <probelab>:/probelab:ro alpine:3 /probelab
//   OOP_URL=http://localhost:18080 OOP_LOGIN=alice OOP_PASSWORD=alice-password-123 \
//     OUT_DIR=qa/synthetics/results/matrix node qa/synthetics/matrix.mjs
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CFG, Suite, signIn, sleep, until } from '../../lib/oop.mjs';
import { browser, goto } from '../../lib/ui.mjs';
import { crop } from '../lib/shot.mjs';

const OUT = CFG.out;
const LAB = 'oop-dev-lab';
const http = (c) => ({ prober: 'http', config: { http: c } });
const tcp = (c) => ({ prober: 'tcp', config: { tcp: c } });
const icmp = (c) => ({ prober: 'icmp', config: { icmp: c } });
const dns = (c) => ({ prober: 'dns', config: { dns: { server: 'lab:5353', ...c } } });
const ip6 = (m) => ({ ...m, config: { ...m.config, ip_protocol: 'ip6' } });

// [id, description, module, target, expectUp, errorRegex or check(result) -> '' when ok, timeout_s]
const CASES = [
  // --- HTTP -------------------------------------------------------------------------------
  ['H01', 'GET 200', http({}), 'http://lab:8080/ok', true],
  ['H02', '500 is down', http({}), 'http://lab:8080/status/500', false, /status 500, expected 2xx/],
  ['H03', '404 accepted when listed', http({ valid_status_codes: [404] }), 'http://lab:8080/status/404', true],
  ['H04', '204 counts as 2xx', http({}), 'http://lab:8080/status/204', true],
  ['H05', '201 with an explicit list', http({ valid_status_codes: [200, 201] }), 'http://lab:8080/status/201', true],
  ['H06', '301 without following is down', http({ no_follow_redirects: true }), 'http://lab:8080/status/301', false, /status 301/],
  ['H07', '3 redirects followed', http({ fail_if_body_not_matches: ['^landed$'] }), 'http://lab:8080/redirect/3', true, (r) => (r.info.redirects === 3 && /\/redirect\/0$/.test(r.info.final_url) ? '' : `redirects=${r.info.redirects} final=${r.info.final_url}`)],
  ['H08', 'redirect loop stops at 10', http({}), 'http://lab:8080/redirect/12', false, /stopped after 10 redirects/],
  ['H09', '302 accepted without following', http({ no_follow_redirects: true, valid_status_codes: [302] }), 'http://lab:8080/redirect/2', true],
  ['H10', 'POST with body and content type', http({ method: 'POST', body: '{"a":1}', headers: { 'Content-Type': 'application/json' }, fail_if_body_not_matches: ['"method":"POST"', '"body":"\\{\\\\"a\\\\":1\\}"', '"Content-Type":\\["application/json"\\]'] }), 'http://lab:8080/echo', true],
  ['H11', 'PUT', http({ method: 'PUT', body: 'x', fail_if_body_not_matches: ['"method":"PUT"'] }), 'http://lab:8080/echo', true],
  ['H12', 'DELETE', http({ method: 'DELETE', fail_if_body_not_matches: ['"method":"DELETE"'] }), 'http://lab:8080/echo', true],
  ['H13', 'custom request header sent', http({ headers: { 'X-Team': 'qa' }, fail_if_body_not_matches: ['"X-Team":\\["qa"\\]'] }), 'http://lab:8080/echo', true],
  ['H14', 'Host header override', http({ headers: { Host: 'custom.example' }, fail_if_body_not_matches: ['"host":"custom.example"'] }), 'http://lab:8080/echo', true],
  ['H15', 'User-Agent identifies the prober', http({ fail_if_body_not_matches: ['nochaos-prober/1.0'] }), 'http://lab:8080/echo', true],
  ['H16', 'basic auth right', http({ basic_auth: { username: 'bob', password: 's3cret' }, fail_if_body_not_matches: ['hello bob'] }), 'http://lab:8080/auth/basic', true],
  ['H17', 'basic auth wrong', http({ basic_auth: { username: 'bob', password: 'nope' } }), 'http://lab:8080/auth/basic', false, /status 401/],
  ['H18', 'no auth', http({}), 'http://lab:8080/auth/basic', false, /status 401/],
  ['H19', 'bearer right', http({ bearer_token: 't0k3n' }), 'http://lab:8080/auth/bearer', true],
  ['H20', 'bearer wrong', http({ bearer_token: 'other' }), 'http://lab:8080/auth/bearer', false, /status 403/],
  ['H21', 'body must match (JSON)', http({ fail_if_body_not_matches: ['"status":\\s*"ok"', '"version":"2\\.'] }), 'http://lab:8080/json', true],
  ['H22', 'body must match, does not', http({ fail_if_body_not_matches: ['"status":"degraded"'] }), 'http://lab:8080/json', false, /does not match/],
  ['H23', 'body must not match, does', http({ fail_if_body_matches: ['(?i)maintenance'] }), 'http://lab:8080/maintenance', false, /the body matches/],
  ['H24', 'body must not match, does not', http({ fail_if_body_matches: ['(?i)maintenance'] }), 'http://lab:8080/ok', true],
  ['H25', 'header must match', http({ fail_if_header_not_matches: [{ header: 'X-Version', regexp: '^v2\\.' }, { header: 'Cache-Control', regexp: 'no-store' }] }), 'http://lab:8080/headers', true],
  ['H26', 'header must match, wrong value', http({ fail_if_header_not_matches: [{ header: 'X-Version', regexp: '^v3' }] }), 'http://lab:8080/headers', false, /header X-Version does not match/],
  ['H27', 'header must match, header missing', http({ fail_if_header_not_matches: [{ header: 'X-Missing', regexp: '.' }] }), 'http://lab:8080/headers', false, /header X-Missing/],
  ['H28', 'slower than the timeout', http({}), 'http://lab:8080/slow/3000', false, /timed out after 1s/, 1],
  ['H29', 'slow within the timeout', http({}), 'http://lab:8080/slow/300', true, (r) => (r.duration_ms >= 300 ? '' : `duration ${r.duration_ms}`), 5],
  ['H30', 'body over 1 MB: only the first MB is matched', http({ fail_if_body_not_matches: ['END-MARKER'] }), 'http://lab:8080/big', false, /does not match/],
  ['H31', 'HEAD', http({ method: 'HEAD' }), 'http://lab:8080/head-only', true],
  ['H32', 'GET where only HEAD works', http({}), 'http://lab:8080/head-only', false, /status 405/],
  ['H33', 'self-signed rejected', http({}), 'https://lab:8443/ok', false, /TLS certificate rejected/],
  ['H34', 'self-signed accepted with insecure_skip_verify', http({ insecure_skip_verify: true }), 'https://lab:8443/ok', true, (r) => {
    const days = (Date.parse(r.cert_expiry) - Date.now()) / 86400000;
    return days > 9 && days < 11 && r.info.tls_version && r.info.cert_subject === 'lab' && r.info.phases.tls_ms > 0 ? '' : `days=${days} tls=${r.info.tls_version} subject=${r.info.cert_subject}`;
  }],
  ['H35', 'fail_if_not_ssl over TLS', http({ insecure_skip_verify: true, fail_if_not_ssl: true }), 'https://lab:8443/ok', true],
  ['H36', 'fail_if_not_ssl over plain HTTP', http({ fail_if_not_ssl: true }), 'http://lab:8080/ok', false, /did not come over TLS/],
  ['H37', 'fail_if_ssl over TLS', http({ insecure_skip_verify: true, fail_if_ssl: true }), 'https://lab:8443/ok', false, /came over TLS/],
  ['H38', 'SNI server name', http({ insecure_skip_verify: true, server_name: 'other.example' }), 'https://lab:8443/ok', true],
  ['H39', 'HTTP proxy with credentials', http({ proxy_url: 'http://u:p@lab:3128', fail_if_header_not_matches: [{ header: 'X-Proxied-By', regexp: 'probelab' }] }), 'http://lab:8080/headers', true, (r) => (r.info.proxy === 'lab:3128' ? '' : `proxy=${r.info.proxy}`)],
  ['H40', 'HTTP proxy without credentials', http({ proxy_url: 'http://lab:3128' }), 'http://lab:8080/ok', false, /407/],
  ['H41', 'HTTPS through the proxy (CONNECT)', http({ proxy_url: 'http://u:p@lab:3128', insecure_skip_verify: true }), 'https://lab:8443/ok', true],
  ['H42', 'SOCKS5 proxy', http({ proxy_url: 'socks5://lab:1080', fail_if_body_not_matches: ['^ok$'] }), 'http://lab:8080/ok', true],
  ['H43', 'proxy not listening', http({ proxy_url: 'socks5://lab:1999' }), 'http://lab:8080/ok', false, /refused/],
  ['H44', 'unknown host', http({}), 'http://nope.invalid/', false, /no such host/],
  ['H45', 'connection refused', http({}), 'http://lab:8099/', false, /refused/],
  ['H46', 'IPv6 only, host without IPv6', ip6(http({})), 'http://lab:8080/ok', false, /./],
  ['H47', 'public site', http({}), 'https://example.com', true, (r) => (r.status_code === 200 && r.cert_expiry ? '' : `status=${r.status_code}`)],
  // --- TCP --------------------------------------------------------------------------------
  ['T01', 'connect', tcp({}), 'lab:6379', true],
  ['T02', 'closed port', tcp({}), 'lab:6390', false, /refused/],
  ['T03', 'Redis PING', tcp({ query_response: [{ send: 'PING' }, { expect: '^\\+PONG' }] }), 'lab:6379', true, (r) => (r.info.last_line === '+PONG' ? '' : `last=${r.info.last_line}`)],
  ['T04', 'Redis wrong answer', tcp({ query_response: [{ send: 'PING' }, { expect: '^\\+WRONG' }] }), 'lab:6379', false, /step 2/, 3],
  ['T05', 'SMTP full dialogue', tcp({ query_response: [{ expect: '^220 ' }, { send: 'EHLO probe' }, { expect: '^250 OK' }, { send: 'QUIT' }, { expect: '^221' }] }), 'lab:2525', true],
  ['T06', 'TLS, self-signed accepted', tcp({ tls: true, insecure_skip_verify: true }), 'lab:8443', true, (r) => (r.cert_expiry && r.info.phases.tls_ms > 0 ? '' : 'no certificate')],
  ['T07', 'TLS, self-signed rejected', tcp({ tls: true }), 'lab:8443', false, /TLS handshake/],
  ['T08', 'TLS against a plain port', tcp({ tls: true, insecure_skip_verify: true }), 'lab:8080', false, /TLS handshake/, 3],
  ['T09', 'through an HTTP CONNECT proxy', tcp({ proxy_url: 'http://u:p@lab:3128', query_response: [{ send: 'PING' }, { expect: '^\\+PONG' }] }), 'lab:6379', true],
  ['T10', 'through SOCKS5', tcp({ proxy_url: 'socks5://lab:1080', query_response: [{ send: 'PING' }, { expect: '^\\+PONG' }] }), 'lab:6379', true],
  ['T11', 'CONNECT proxy without credentials', tcp({ proxy_url: 'http://lab:3128' }), 'lab:6379', false, /407/],
  ['T12', 'expect on a port that stays silent', tcp({ query_response: [{ expect: '^hello' }] }), 'lab:5353', false, /timed out|no line matched/, 2],
  ['T13', 'public TLS', tcp({ tls: true }), 'example.com:443', true],
  // --- ICMP -------------------------------------------------------------------------------
  ['I01', 'ping a host of the stack', icmp({}), 'lab', true, (r) => (r.info.sent === 3 && r.info.received === 3 ? '' : JSON.stringify(r.info))],
  ['I02', '5 echo requests', icmp({ count: 5 }), 'lab', true, (r) => (r.info.sent === 5 ? '' : `sent=${r.info.sent}`)],
  ['I03', '1000-byte payload', icmp({ payload_size: 1000 }), 'lab', true],
  ['I04', 'no reply (TEST-NET address)', icmp({ count: 2 }), '192.0.2.1', false, /no reply to 2 echo requests/, 3],
  ['I05', 'public resolver', icmp({}), '1.1.1.1', true],
  ['I06', 'public, no loss allowed', icmp({ count: 4, max_loss_percent: 0 }), '1.1.1.1', true],
  ['I07', 'unknown host', icmp({}), 'nope.invalid', false, /no such host/],
  // --- DNS --------------------------------------------------------------------------------
  ['D01', 'A records', dns({ fail_if_no_answer: true }), 'lab.test', true, (r) => (r.info.answers?.length === 2 ? '' : JSON.stringify(r.info.answers))],
  ['D02', 'answer must match', dns({ answer_matches: ['IN A 10\\.10\\.10\\.11$'] }), 'lab.test', true],
  ['D03', 'answer must match, none does', dns({ answer_matches: ['IN A 10\\.9\\.'] }), 'lab.test', false, /no answer matches/],
  ['D04', 'AAAA', dns({ query_type: 'AAAA', answer_matches: ['2001:db8::1'] }), 'lab.test', true],
  ['D05', 'MX', dns({ query_type: 'MX', answer_matches: ['IN MX 10 mail\\.lab\\.test\\.'] }), 'lab.test', true],
  ['D06', 'TXT', dns({ query_type: 'TXT', answer_matches: ['v=spf1 -all'] }), 'lab.test', true],
  ['D07', 'CNAME', dns({ query_type: 'CNAME', answer_matches: ['IN CNAME lab\\.test\\.'] }), 'www.lab.test', true],
  ['D08', 'NXDOMAIN is down', dns({}), 'nx.test', false, /rcode NXDOMAIN, expected NOERROR/],
  ['D09', 'NXDOMAIN accepted when listed', dns({ valid_rcodes: ['NXDOMAIN'] }), 'nx.test', true],
  ['D10', 'REFUSED', dns({}), 'refused.test', false, /rcode REFUSED/],
  ['D11', 'no answer with fail_if_no_answer', dns({ fail_if_no_answer: true }), 'empty.test', false, /no A record for empty\.test/],
  ['D12', 'no answer, allowed', dns({}), 'empty.test', true],
  ['D13', 'server never replies (UDP)', dns({}), 'silent.test', false, /timed out/, 2],
  ['D14', 'over TCP', dns({ transport: 'tcp', fail_if_no_answer: true }), 'lab.test', true],
  ['D15', 'over TCP, never replies', dns({ transport: 'tcp' }), 'silent.test', false, /timed out/, 2],
  ['D16', 'public name at 1.1.1.1', { prober: 'dns', config: { dns: { fail_if_no_answer: true } } }, 'example.com', true],
  ['D17', 'public MX at 8.8.8.8 over TCP', { prober: 'dns', config: { dns: { server: '8.8.8.8', query_type: 'MX', transport: 'tcp', fail_if_no_answer: true } } }, 'gmail.com', true],
  ['D18', 'server not listening (TCP)', dns({ server: 'lab:5399', transport: 'tcp' }), 'lab.test', false, /refused/],
];

// Inputs the API must refuse (HTTP 400), before anything is dialed.
const INVALID = [
  ['V01', 'unknown method', http({ method: 'TRACE' }), 'http://lab:8080/', /method must be/],
  ['V02', 'invalid regular expression', http({ fail_if_body_matches: ['(unclosed'] }), 'http://lab:8080/', /not a valid expression/],
  ['V03', 'header value with a line break', http({ headers: { 'X-A': 'a\r\nInjected: 1' } }), 'http://lab:8080/', /line break/],
  ['V04', 'basic auth and bearer together', http({ bearer_token: 't', basic_auth: { username: 'u', password: 'p' } }), 'http://lab:8080/', /not both/],
  ['V05', 'proxy with an unsupported scheme', http({ proxy_url: 'ftp://proxy:21' }), 'http://lab:8080/', /proxy_url scheme/],
  ['V06', 'http target that is not http(s)', http({}), 'ftp://lab/', /http:\/\/ or https:\/\//],
  ['V07', 'credentials in the URL', http({}), 'https://user:pw@lab/', /credentials/],
  ['V08', 'tcp target without a port', tcp({}), 'lab', /host:port/],
  ['V09', 'empty dialogue step', tcp({ query_response: [{}] }), 'lab:6379', /step 1/],
  ['V10', 'icmp count over 10', icmp({ count: 50 }), 'lab', /count must be/],
  ['V11', 'icmp target with a port', icmp({}), 'lab:80', /host name or an IP/],
  ['V12', 'dns query type not offered', dns({ query_type: 'AXFR' }), 'lab.test', /query_type/],
  ['V13', 'dns rcode unknown', dns({ valid_rcodes: ['BOGUS'] }), 'lab.test', /rcode/],
  ['V14', 'unknown prober', { prober: 'smtp', config: {} }, 'lab:25', /prober must be/],
];

async function test(c, module, target, timeout) {
  for (;;) {
    const r = await c.post('/api/probes/test', { target, module_config: { name: 'matrix', ...module }, timeout_s: timeout });
    if (r.status !== 429) return r;
    await sleep(15000); // 30 tests per minute per account (the API's limit)
  }
}

await new Suite('synthetics-matrix').run(async (s) => {
  const c = await signIn(s);
  mkdirSync(OUT, { recursive: true });
  const rows = [];
  // Leftovers.
  for (const p of (await c.get('/api/probes')).json?.probes || []) if (p.name.startsWith('MX ')) await c.del(`/api/probes/${p.id}`);
  for (const m of (await c.get('/api/probe-modules')).json || []) if (m.name.startsWith('mx-')) await c.del(`/api/probe-modules/${m.id}`);
  for (const a of (await c.get('/api/alerts')).json || []) if (a.name.startsWith('MX ')) await c.del(`/api/alerts/${a.id}`);

  // --- 1. the matrix, through Test ----------------------------------------------------------
  for (const [id, desc, module, target, up, expect, timeout = 5] of CASES) {
    const r = await test(c, module, target, timeout);
    const res = r.json?.result;
    let problem = '';
    if (r.status !== 200) problem = `HTTP ${r.status} ${r.json?.error || ''}`;
    else if (res.success !== up) problem = `got ${res.success ? 'up' : `down: ${res.error}`}`;
    else if (expect instanceof RegExp && !expect.test(res.error || '')) problem = `error "${res.error}" does not match ${expect}`;
    else if (typeof expect === 'function') problem = expect(res);
    const outcome = res ? (res.success ? 'up' : `down: ${res.error}`) : `HTTP ${r.status}`;
    rows.push({ id, prober: module.prober, desc, target, expected: up ? 'up' : `down${expect instanceof RegExp ? ` (${expect.source})` : ''}`, outcome, ms: res?.duration_ms, ok: !problem });
    s.check(`${id} [${module.prober}] ${desc}`, !problem, problem || `${outcome}, ${res?.duration_ms} ms`);
  }
  for (const [id, desc, module, target, expect] of INVALID) {
    const r = await test(c, module, target, 5);
    const ok = r.status === 400 && expect.test(r.json?.error || '');
    rows.push({ id, prober: module.prober, desc, target, expected: `400 (${expect.source})`, outcome: `HTTP ${r.status}: ${r.json?.error || ''}`, ok });
    s.check(`${id} refused: ${desc}`, ok, `HTTP ${r.status} ${r.json?.error || ''}`);
  }

  // --- 2. scheduled probes from saved custom modules ----------------------------------------
  const mods = [
    ['mx-api-json', http({ method: 'GET', headers: { Accept: 'application/json' }, fail_if_body_not_matches: ['"status":"ok"'], fail_if_header_not_matches: [{ header: 'Content-Type', regexp: '^application/json' }] }), 'http://lab:8080/json'],
    ['mx-basic-auth', http({ basic_auth: { username: 'bob', password: 's3cret' } }), 'http://lab:8080/auth/basic'],
    ['mx-via-proxy', http({ proxy_url: 'http://u:p@lab:3128' }), 'http://lab:8080/ok'],
    ['mx-self-signed', http({ insecure_skip_verify: true }), 'https://lab:8443/ok'],
    ['mx-redis-ping', tcp({ query_response: [{ send: 'PING' }, { expect: '^\\+PONG' }] }), 'lab:6379'],
    ['mx-smtp', tcp({ query_response: [{ expect: '^220 ' }, { send: 'EHLO probe' }, { expect: '^250 OK' }] }), 'lab:2525'],
    ['mx-ping-5', icmp({ count: 5 }), 'lab'],
    ['mx-dns-lab', dns({ fail_if_no_answer: true, answer_matches: ['10\\.10\\.10\\.10'] }), 'lab.test'],
    ['mx-dns-mx', dns({ query_type: 'MX', transport: 'tcp' }), 'lab.test'],
  ];
  const probeIds = {};
  for (const [name, m, target] of mods) {
    let r = await c.post('/api/probe-modules', { name, description: `matrix: ${target}`, ...m });
    s.check(`M ${name}: module saved`, r.status === 201, `HTTP ${r.status} ${r.json?.error || ''}`);
    r = await c.post('/api/probes', { name: `MX ${name}`, target, module: name, interval_s: 30, timeout_s: 5, labels: { suite: 'matrix', prober: m.prober } });
    probeIds[name] = r.json?.id;
    s.check(`M ${name}: probe scheduled every 30 s`, r.status === 201, `HTTP ${r.status} ${r.json?.error || ''}`);
  }
  r0: {
    const r = await c.post('/api/alerts', { name: 'MX Redis down', kind: 'probe', op: '>=', threshold: 2, window_s: 300, for_s: 0, severity: 'critical', environment: '', enabled: true, config: { probe: probeIds['mx-redis-ping'], metric: 'failures' } });
    probeIds.alert = r.json?.id;
    s.check('M alert on the Redis probe', r.status === 201, `HTTP ${r.status}`);
    break r0;
  }
  const ours = async () => ((await c.get('/api/probes')).json?.probes || []).filter((p) => p.name.startsWith('MX '));
  let list = (await until(async () => {
    const l = await ours();
    return { done: l.length === mods.length && l.every((p) => (p.summary?.recent?.length || 0) >= 2), l };
  }, { timeout: 180000, every: 5000 })).l || [];
  for (const p of list) s.check(`M ${p.name}: up after 2 scheduled checks`, p.last_success === true && p.summary.recent.every((t) => t.success), `${p.last_error || ''} checks=${p.summary?.recent?.length}`);

  // --- 3. outage of the lab: incidents open, the alert fires, then everything recovers -------
  // Off the network, not paused: a paused container still answers ping (the
  // kernel replies), so ICMP would rightly stay up.
  execFileSync('docker', ['network', 'disconnect', 'oop-dev_default', LAB]);
  const downAt = Date.now();
  try {
    list = (await until(async () => {
      const l = await ours();
      return { done: l.every((p) => p.failures >= 2), l };
    }, { timeout: 180000, every: 5000 })).l || [];
    for (const p of list) s.check(`O ${p.name}: down while the lab is offline`, p.last_success === false && p.failures >= 2, `failures=${p.failures} ${p.last_error}`);
    const fired = await until(async () => {
      const a = (await c.get(`/api/alerts/${probeIds.alert}`)).json;
      return { done: a?.status?.state === 'firing', a };
    }, { timeout: 150000, every: 5000 });
    s.check('O the Redis alert fires', fired.a?.status?.state === 'firing', fired.a?.status?.state);
  } finally {
    execFileSync('docker', ['network', 'connect', '--alias', 'lab', 'oop-dev_default', LAB]);
  }
  const upAt = Date.now();
  list = (await until(async () => {
    const l = await ours();
    return { done: l.every((p) => p.last_success === true), l };
  }, { timeout: 120000, every: 5000 })).l || [];
  for (const p of list) s.check(`O ${p.name}: back up after the outage`, p.last_success === true, p.last_error);
  for (const [name, id] of Object.entries(probeIds)) {
    if (name === 'alert') continue;
    const d = (await c.get(`/api/probes/${id}?range=1h`)).json?.detail;
    const inc = d?.incidents?.[0];
    const lasted = inc?.duration_s || 0;
    const outage = (upAt - downAt) / 1000;
    s.check(`O ${name}: one closed incident about as long as the outage`, d?.incidents?.length === 1 && inc.end && lasted > outage * 0.5 && lasted < outage + 75,
      `incidents=${d?.incidents?.length} lasted=${Math.round(lasted)} s outage=${Math.round(outage)} s first error=${inc?.error}`);
  }
  const resolved = await until(async () => {
    const a = (await c.get(`/api/alerts/${probeIds.alert}`)).json;
    return { done: a?.status?.state === 'ok', a };
  }, { timeout: 150000, every: 5000 });
  s.check('O the Redis alert resolves', resolved.a?.status?.state === 'ok', resolved.a?.status?.state);
  const hist = (await c.get(`/api/alerts/${probeIds.alert}/history`)).json || [];
  s.check('O alert history has firing then ok', hist.some((h) => h.to === 'firing') && hist.some((h) => h.from === 'firing' && h.to === 'ok'), JSON.stringify(hist.map((h) => `${h.from}->${h.to}`)));

  // --- 4. plan limit and a burst of slow probes -----------------------------------------------
  const lim = (await c.get('/api/probes')).json;
  const free = lim.limits.max_probes - lim.used;
  const burst = [];
  for (let i = 0; i < free; i++) {
    const r = await c.post('/api/probes', { name: `MX burst ${String(i).padStart(2, '0')}`, target: 'http://lab:8080/slow/2000', module: 'http_2xx', interval_s: 30, timeout_s: 5 });
    if (r.status === 201) burst.push(r.json.id);
  }
  s.check(`L fills the plan (${lim.limits.max_probes} probes)`, burst.length === free, `${burst.length} of ${free}`);
  const over = await c.post('/api/probes', { name: 'MX one too many', target: 'http://lab:8080/ok', module: 'http_2xx', interval_s: 30 });
  s.check('L one more is refused with 409', over.status === 409 && /limit/.test(over.json?.error), `HTTP ${over.status} ${over.json?.error}`);
  const start = Date.now();
  const burstDone = await until(async () => {
    const l = ((await c.get('/api/probes')).json?.probes || []).filter((p) => p.name.startsWith('MX burst'));
    return { done: l.length === burst.length && l.every((p) => p.last_run_at && p.last_success), l };
  }, { timeout: 120000, every: 3000 });
  const tookS = (Date.now() - start) / 1000;
  s.check(`L ${burst.length} slow probes (2 s each) all ran within one interval and a half`, burstDone.done && tookS < 50, `${Math.round(tookS)} s, ${burstDone.l?.filter((p) => p.last_success).length} up`);

  // --- evidence: table and screenshots ------------------------------------------------------------
  const md = ['| # | Prober | Case | Target | Expected | Outcome | ms | |', '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map((x) => `| ${x.id} | ${x.prober} | ${x.desc} | \`${x.target}\` | ${x.expected.replace(/\|/g, '\\|')} | ${x.outcome.replace(/\|/g, '\\|').slice(0, 120)} | ${x.ms != null ? Math.round(x.ms * 10) / 10 : ''} | ${x.ok ? 'PASSED' : 'FAILED'} |`)];
  writeFileSync(join(OUT, 'matrix.md'), `${md.join('\n')}\n`);
  writeFileSync(join(OUT, 'matrix.json'), JSON.stringify(rows, null, 2));

  const { page, state } = await browser(s, c);
  await goto(page, `${CFG.url}/probes`, { waitUntil: 'networkidle2' });
  await page.waitForSelector('table.table tbody tr');
  await page.type('input[placeholder="Name, target or label"]', 'suite=matrix');
  await sleep(800);
  await crop(page, join(OUT, 'm1-matrix-probes-after-outage.png'), { selector: '.card:has(table.table)', maxHeight: 900 });
  await goto(page, `${CFG.url}/probes/${probeIds['mx-redis-ping']}?`, { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => document.body.innerText.includes('Incidents'));
  await sleep(1500);
  await crop(page, join(OUT, 'm2-redis-detail.png'), { selector: 'main', maxHeight: 1400 });
  await goto(page, `${CFG.url}/alerts/${probeIds.alert}`, { waitUntil: 'networkidle2' });
  await sleep(1500);
  await crop(page, join(OUT, 'm3-redis-alert-resolved.png'), { selector: 'main', maxHeight: 650 });
  await goto(page, `${CFG.url}/alerts`, { waitUntil: 'networkidle2' });
  await sleep(1200);
  await crop(page, join(OUT, 'm4-alerts-list.png'), { selector: '.card:has(table)', maxHeight: 700 });
  s.check('UI no JavaScript errors', state.errors.length === 0, state.errors.slice(0, 3).join(' | '));

  // Burst probes go; the matrix probes stay for the history screenshots (KEEP=0 removes them too).
  for (const id of burst) await c.del(`/api/probes/${id}`);
  if (process.env.KEEP === '0') {
    for (const p of await ours()) await c.del(`/api/probes/${p.id}`);
    for (const m of (await c.get('/api/probe-modules')).json || []) if (m.name.startsWith('mx-')) await c.del(`/api/probe-modules/${m.id}`);
    await c.del(`/api/alerts/${probeIds.alert}`);
  }
});
