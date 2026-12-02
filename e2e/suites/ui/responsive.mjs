// Responsive check of every module route: each page of each module (the
// portal's lib/nav.js and lib/features.js) plus detail pages found through
// the API, opened on a phone (390 px) and a desktop (1440 px). Fails on a
// horizontal page scroll (document wider than the viewport), a crash, a
// JavaScript error or a failed API call; lists what sticks out and the tap
// targets under 40 px as info. Modules the account has off must show the
// "not turned on" page and make no call to that module's API.
//
//   node suites/ui/responsive.mjs                                  # the account in OOP_LOGIN
//   OOP_URL=http://localhost:5173 node suites/ui/responsive.mjs    # local vite dev server
//   UI_WIDTHS=390 UI_SHOTS=/tmp/shots UI_ACCOUNT=login node suites/ui/responsive.mjs
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { CFG, Suite, signIn } from '../../lib/oop.mjs';
import { browser } from '../../lib/ui.mjs';
import { API_OF, ROUTES, details } from './routes.mjs';

// Grafana's own UI gets 403s as a Viewer.
const GRAFANA = [/403 GET \/grafana\/api\//];

const slug = (p) => p.replace(/^\//, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home';

await new Suite('ui-responsive').run(async (s) => {
  const c = await signIn(s);
  const modules = c.me.modules || {};
  const on = (m) => m === 'core' || modules[m] === true;
  const widths = CFG.get('UI_WIDTHS', '390,1440').split(',').map(Number).filter(Boolean);
  const shots = CFG.get('UI_SHOTS', '') || join(s.dir, 'shots');
  mkdirSync(shots, { recursive: true });
  const only = CFG.get('UI_ONLY', '');
  let pages = Object.entries(ROUTES).filter(([m]) => on(m)).flatMap(([, ps]) => ps);
  pages.push(...await details(c, on));
  if (only) pages = pages.filter((p) => p.includes(only));
  s.info('modules on', Object.keys(modules).filter((m) => modules[m]).join(' '));

  for (const width of widths) {
    const phone = width < 600;
    const { page, state, visit } = await browser(s, c, { viewport: phone ? { width, height: 844, isMobile: true, hasTouch: true } : { width, height: 900 } });
    for (const p of pages) {
      const r = await visit(p, { label: `${p} [${width}]`, allowFailed: GRAFANA, allowErrors: [/status of 403/], shot: false, settle: 2000 });
      if (!r) continue;
      const m = await page.evaluate((vw) => {
        // The page scrolls inside #main (overflow-y: auto makes it a
        // horizontal scroller too), so the document alone never overflows.
        const main = document.querySelector('#main');
        const over = Math.max(document.documentElement.scrollWidth - window.innerWidth, main ? main.scrollWidth - main.clientWidth : 0);
        const edge = main ? main.getBoundingClientRect().right : vw;
        // Inside a scroller of its own (a table, a code block, a chip row): fine.
        const clipped = (el) => {
          for (let e = el.parentElement; e && e !== main && e !== document.body; e = e.parentElement) {
            if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(e).overflowX)) return true;
          }
          return false;
        };
        const name = (e) => `${e.tagName.toLowerCase()}${typeof e.className === 'string' && e.className.trim() ? `.${e.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''}`;
        const wide = [...(main || document.body).querySelectorAll('*')]
          .filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.right > Math.min(vw, edge) + 1 && !clipped(e); })
          .slice(0, 6).map((e) => `${name(e)} (${Math.round(e.getBoundingClientRect().right)}px)`);
        const small = [...document.querySelectorAll('#main a, #main button, #main select, #main input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])')]
          .filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && b.height < 32 && b.width < 40; }).map(name);
        return { over, wide, small: [...new Set(small)].slice(0, 6), smallN: small.length };
      }, width);
      // Scroll back to the left edge before the screenshot.
      await page.evaluate(() => document.querySelector('#main')?.scrollTo({ left: 0 }));
      s.check(`${p} [${width}]: no horizontal scroll`, m.over <= 1, m.over > 1 ? `${m.over}px: ${m.wide.join(', ')}` : 'ok');
      if (phone && m.smallN) s.info(`${p} [${width}] small tap targets`, `${m.smallN}: ${m.small.join(' ')}`);
      await page.screenshot({ path: join(shots, `${slug(p).slice(0, 60)}-${width}.png`) });
    }
    if (only) continue;
    // Off modules: the route shows the "not turned on" page and calls nothing of that module.
    for (const [m, ps] of Object.entries(ROUTES)) {
      if (on(m) || !API_OF[m]) continue;
      state.failed.length = 0;
      const calls = [];
      const hook = (req) => { if (API_OF[m].test(new URL(req.url()).pathname)) calls.push(new URL(req.url()).pathname); };
      page.on('request', hook);
      const r = await visit(ps[0], { label: `${ps[0]} [${width}, ${m} off]`, shot: false, settle: 1500, allowFailed: GRAFANA, allowErrors: [/status of 403/] });
      page.off('request', hook);
      if (!r) continue;
      s.check(`${ps[0]} [${width}]: ${m} off shows the gate`, /not turned on/i.test(r.text), r.text.slice(0, 80).replace(/\s+/g, ' '));
      s.check(`${ps[0]} [${width}]: ${m} off makes no ${m} API call`, calls.length === 0, calls.slice(0, 3).join(' '));
    }
  }
});
