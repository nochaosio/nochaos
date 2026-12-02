import puppeteer from 'puppeteer-core';
import { CFG, Suite, apiKey, signIn, sleep, until } from '../../../lib/oop.mjs';
import { snippet } from '../../../lib/onboard.mjs';
import { DESKTOP_UA, serveSite } from '../../../lib/site.mjs';
import { browser } from '../../../lib/ui.mjs';

await new Suite('onboarding/browser-rum').run(async (s) => {
  const c = await signIn(s);
  if (!c.me.modules.rum) { s.skip('Browser (RUM)', 'module rum is off for this account'); return; }
  const key = await apiKey(s, c);
  const code = await snippet(s, c, 'browser', key, { host: true }); // the page runs in a browser here
  s.check('snippet is a script tag from the portal plus init', code.includes(`<script src="${CFG.url}/sdk/nochaos.js"></script>`) && code.includes('Nochaos.init('), code.split('\n')[1]);
  s.check('snippet does not point to unpublished packages', !/@nochaos\/browser/.test(code));
  // Keep a handle on the recorder the snippet creates, to read the session id.
  const head = code.replace('Nochaos.init(', 'window.__rec = Nochaos.init(');
  const site = await serveSite(() => head);
  s.onCleanup(() => site.close());
  const b = await puppeteer.launch({ executablePath: CFG.chrome, headless: true, args: ['--no-sandbox', `--user-agent=${DESKTOP_UA}`] });
  s.onCleanup(() => b.close());
  const p = await b.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${site.url}/shop`, { waitUntil: 'networkidle2' });
  await sleep(1000);
  s.check('SDK loads and starts recording on the customer page', await p.evaluate(() => !!window.__rec?.recording), errors.join(' | '));
  const id = await p.evaluate(() => window.__rec.sessionId);
  await p.type('#secret', 'super secret');
  await p.click('#ok');
  await p.click('#boom');
  // The button throws from a setTimeout: a click on the link in the same
  // millisecond raced the error against the page's unload.
  await sleep(300);
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle2' }), p.click('#next')]);
  await sleep(1500);
  await p.evaluate(() => window.__rec.stop());
  await sleep(1500);
  await b.close();

  const sess = await until(async () => {
    const r = await c.get(`/api/sessions/${id}`);
    return { done: r.status === 200 && r.json?.status === 'closed', j: r.json };
  }, { timeout: 120000 });
  const sum = ((await c.get('/api/sessions?range=1h&limit=100')).json?.sessions || []).find((x) => x.session_id === id) || {};
  s.check('session recorded', !!sess.done, `${id} ${sum.status}`);
  s.check('attributes from the snippet (release)', sum.attributes?.release === '2026.10.3', JSON.stringify(sum.attributes));
  s.check('two pages, desktop Chrome', sum.page_count === 2 && sum.browser === 'Chrome' && sum.device_type === 'desktop', `${sum.page_count} ${sum.browser} ${sum.device_type}`);
  s.check('the exception counted', sum.error_count >= 1, sum.error_count);
  if (c.me.limits?.rum?.replay) {
    const ev = await c.get(`/api/sessions/${id}/events`);
    s.check('replay recorded, input masked (privacy: balanced)', ev.status === 200 && ev.text.includes('"type":2') && !ev.text.includes('super secret'), `HTTP ${ev.status}`);
  }
  const { visit } = await browser(s, c);
  await visit(`/sessions/${id}`, { expect: ['Chrome'], settle: 4000 });
});
