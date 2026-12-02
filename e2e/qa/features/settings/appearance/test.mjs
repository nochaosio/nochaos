// Settings > Appearance: pick a theme, persist after reload, list without duplicates.
import { CFG } from '../../../../lib/oop.mjs';
import { Feature, open } from '../../lib/qa.mjs';

const SPEC = {
  title: 'Settings > Appearance',
  objetivo: 'Verify switching the theme from the screen, persistence after reload, application on other pages and the theme list (no duplicates).',
  pre: ['Account `e2e-tests` with a session'],
  passos: ['Open `/appearance` and read the theme cards', 'Click a light theme and a dark theme', 'Reload and check `data-omarchy`', 'Open `/services` and check the applied theme', 'Go back to the default theme'],
  entrada: '- Themes: `catppuccin-latte` (light) and `kanagawa` (dark)',
  esperado: ['theme applied on click', 'kept after reload and on another page', 'unique theme names (not both "Last Horizon" and "Lasthorizon")'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  await f.signIn();
  let page = await open(f, '/appearance');
  const cards = await page.evaluate(() => [...document.querySelectorAll('button.theme-card')].map((b) => ({ name: b.querySelector('.strong')?.innerText.trim() || b.innerText.trim().split('\n')[0], on: b.getAttribute('aria-pressed') === 'true' })));
  f.ui('theme cards listed', cards.length > 3, `${cards.length} themes`);
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const dups = cards.map((x) => x.name).filter((n, i, a) => a.findIndex((y) => norm(y) === norm(n)) !== i);
  f.uxc('unique theme names', dups.length === 0, dups.join(', ') || 'ok');
  if (dups.length) f.bug({ sev: 'low', title: `Appearance: duplicate theme (${dups.join(', ')})`, known: 'production-readiness "duplicate theme (Last Horizon and Lasthorizon)"', detail: 'Confirmed.' });
  await f.crop(page, 'appearance-themes', { selector: '#main' , maxHeight: 700 }, 'Theme cards');
  const pick = async (label) => { await page.evaluate((l) => [...document.querySelectorAll('button.theme-card')].find((b) => b.innerText.toLowerCase().includes(l))?.click(), label); await new Promise((r) => setTimeout(r, 800)); return page.evaluate(() => document.documentElement.dataset.omarchy); };
  // No ?theme in the URL: the theme comes from the saved choice.
  await page.goto(`${CFG.url}/appearance`, { waitUntil: 'networkidle2' }); await new Promise((r) => setTimeout(r, 1000));
  const light = await pick('latte');
  f.ui('click applies Catppuccin Latte', light === 'catppuccin-latte', light);
  await f.crop(page, 'appearance-light', { selector: 'button.theme-card.on' }, 'Light theme selected');
  await page.reload({ waitUntil: 'networkidle2' }); await new Promise((r) => setTimeout(r, 800));
  f.ui('kept after reload', (await page.evaluate(() => document.documentElement.dataset.omarchy)) === 'catppuccin-latte');
  await page.goto(`${CFG.url}/services`, { waitUntil: 'networkidle2' }); await new Promise((r) => setTimeout(r, 800));
  f.ui('applied on another page', (await page.evaluate(() => document.documentElement.dataset.omarchy)) === 'catppuccin-latte');
  await page.goto(`${CFG.url}/appearance`, { waitUntil: 'networkidle2' }); await new Promise((r) => setTimeout(r, 800));
  const dark = await pick('kanagawa');
  f.ui('back to Kanagawa', dark === 'kanagawa', dark);
  await f.screen('/appearance', { label: 'Appearance', expect: [/theme/i], variants: ['mobile'], crops: [] });
});
