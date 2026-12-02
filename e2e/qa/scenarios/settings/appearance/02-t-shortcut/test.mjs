// Settings > Appearance, scenario 02: the t key switches the theme on any page, shift+t goes back, and typing "t" in a field does not switch it.
import { scenario } from '../../../lib/scenario.mjs';
import { CFG, sleep } from '../../../../../lib/oop.mjs';

await scenario(import.meta.url, {
  title: 'Settings > Appearance: t keyboard shortcut to switch the theme',
  objetivo: 'The shortcut announced on the page ("Press T anywhere to cycle them") works outside Appearance, goes back with shift+t and does not get in the way of someone typing in a search field.',
  pre: ['Account `e2e-tests` signed in'],
  passos: ['Open APM > Services without ?theme', 'Press t and read `data-omarchy`', 'Press shift+t', 'Focus "Filter services" and type `t`', 'Reload after a t'],
  entrada: '- Keys `t`, `Shift+T`; text `t` in the filter',
  esperado: ['t switches to another theme', 'shift+t goes back to the previous one', 'Typing in the filter does not switch the theme', 'Theme picked with the shortcut stays saved'],
}, async (f) => {
  await f.signIn();
  const t = await f.desk('/services');
  await t.page.goto(`${CFG.url}/services`, { waitUntil: 'networkidle2' }); await sleep(1500);
  const cur = () => t.page.evaluate(() => document.documentElement.dataset.omarchy);
  await t.page.evaluate(() => document.activeElement?.blur());
  const a = await cur();
  await t.press('t'); await sleep(1500);
  const b = await cur();
  f.ui('t switches the theme', b && b !== a, `${a} -> ${b}`);
  await t.page.keyboard.down('Shift'); await t.page.keyboard.press('T'); await t.page.keyboard.up('Shift'); await sleep(1500);
  f.ui('shift+t goes back to the previous one', (await cur()) === a, await cur());
  const fld = await t.field('Filter services');
  if (fld) {
    await fld.click(); await t.page.keyboard.type('t'); await sleep(800);
    f.ui('typing "t" in a field does not switch the theme', (await cur()) === a, await cur());
    await t.page.evaluate(() => document.activeElement?.blur());
  } else f.info('filter', '"Filter services" field not found');
  await t.press('t'); await sleep(1500);
  const c = await cur();
  await t.page.reload({ waitUntil: 'networkidle2' }); await sleep(1500);
  f.ui('theme from the shortcut stays saved', (await cur()) === c, `${c} -> ${await cur()}`);
  await t.page.goto(`${CFG.url}/appearance?theme=kanagawa`, { waitUntil: 'networkidle2' }); await sleep(800);
  t.clean();
});
