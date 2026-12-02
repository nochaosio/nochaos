// Settings > Appearance, scenario 01: picking a theme from its card applies it right away, survives a reload and holds on other pages.
import { scenario } from '../../../lib/scenario.mjs';
import { CFG, sleep } from '../../../../../lib/oop.mjs';

await scenario(import.meta.url, {
  title: 'Settings > Appearance: change the theme and keep it',
  objetivo: 'The user picks a light theme for a presentation: the switch is immediate, the card is marked as active, and the theme stays after reloading and on other pages.',
  pre: ['Account `e2e-tests` signed in; browser with no saved theme'],
  passos: ['Open Appearance (no ?theme in the URL)', 'Click the "Catppuccin Latte" card', 'Check `data-omarchy`, the "active" badge and the Light group', 'Reload', 'Open APM > Services', 'Go back and click "Kanagawa"'],
  entrada: '- Themes `catppuccin-latte` and `kanagawa`',
  esperado: ['`data-omarchy=catppuccin-latte` on click and card with aria-pressed and "active"', 'Kept after reloading and on /services', 'Kanagawa applied at the end'],
}, async (f) => {
  await f.signIn();
  const t = await f.desk('/appearance');
  const go = async (p) => { await t.page.goto(`${CFG.url}${p}`, { waitUntil: 'networkidle2' }); await sleep(1200); };
  const cur = () => t.page.evaluate(() => document.documentElement.dataset.omarchy);
  await go('/appearance');
  const cards = await t.page.evaluate(() => document.querySelectorAll('button.theme-card').length);
  f.ui('theme cards listed (Dark and Light groups)', cards > 3, `${cards} cards`);
  const names = await t.page.evaluate(() => [...document.querySelectorAll('button.theme-card .strong')].map((x) => x.innerText.trim()));
  const norm = (x) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  const dups = names.filter((n, i) => names.findIndex((y) => norm(y) === norm(n)) !== i);
  f.uxc('unique theme names', dups.length === 0, dups.join(', ') || 'ok');
  if (dups.length) f.bug({ sev: 'low', title: `Appearance: duplicated theme in the list (${dups.join(', ')})`, detail: 'Two cards for the same theme with different spellings (ids last-horizon and lasthorizon).' });
  await t.see([/dark \(\d+\)/i, /light \(\d+\)/i], { label: 'Dark (N) and Light (N) groups' });
  await t.click('Catppuccin Latte', { within: '#main' });
  f.ui('click applies catppuccin-latte', (await cur()) === 'catppuccin-latte', await cur());
  const on = await t.page.evaluate(() => { const b = document.querySelector('button.theme-card[aria-pressed="true"]'); return b && b.innerText; });
  f.ui('card marked as active', /Catppuccin Latte/i.test(on || '') && /active/i.test(on || ''), (on || '').replace(/\s+/g, ' '));
  await t.shot('latte', { selector: 'button.theme-card.on' }, 'Catppuccin Latte active');
  await t.page.reload({ waitUntil: 'networkidle2' }); await sleep(1200);
  f.ui('kept after reloading', (await cur()) === 'catppuccin-latte', await cur());
  await go('/services');
  f.ui('applied on another page', (await cur()) === 'catppuccin-latte', await cur());
  await t.shot('services-claro', { selector: '#main', maxHeight: 500 }, 'Services in the light theme');
  await go('/appearance');
  const pick = await t.page.evaluate(() => { const b = [...document.querySelectorAll('button.theme-card')].find((x) => /kanagawa/i.test(x.innerText)); b?.click(); return b?.innerText.replace(/\s+/g, ' '); });
  await sleep(900);
  f.ui('click the Kanagawa card', !!pick, pick || 'not found');
  f.ui('back to Kanagawa', (await cur()) === 'kanagawa', await cur());
  t.clean();
});
