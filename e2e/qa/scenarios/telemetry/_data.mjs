// Turned-off module scenarios (Telemetry > Schema changes / Telemetry flow).
import { sleep } from '../../../lib/oop.mjs';

/** Opens the module route and returns where it ended, what the page says and whether the menu shows the item. */
export async function openOff(f, path, label) {
  const t = await f.desk(path);
  await sleep(1500);
  const at = t.url().pathname;
  const text = await t.text();
  const menu = await t.page.evaluate((l) => [...document.querySelectorAll('nav a, aside a, header a')].some((a) => a.innerText.trim() === l), label);
  return { t, at, text, menu };
}

/** Searches in Ctrl+K and returns the option labels. */
export async function palette(t, q) {
  await t.page.keyboard.down('Control'); await t.page.keyboard.press('k'); await t.page.keyboard.up('Control');
  await sleep(600);
  const inp = await t.page.$('input[placeholder^="Search pages"]');
  if (!inp) return null;
  await inp.type(q, { delay: 20 });
  await sleep(800);
  const opts = await t.page.$$eval('[role=dialog] [role=option]', (xs) => xs.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  return opts;
}
