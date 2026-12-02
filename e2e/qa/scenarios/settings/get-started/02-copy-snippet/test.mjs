// Settings > Get started, scenario 02: the Copy button puts exactly the snippet in the clipboard and confirms with "Copied".
import { scenario } from '../../../lib/scenario.mjs';
import { CFG, sleep } from '../../../../../lib/oop.mjs';

await scenario(import.meta.url, {
  title: 'Settings > Get started: copy the snippet with one click',
  objetivo: 'The user copies the Collector configuration without selecting text by hand; the copied content is identical to what is shown and the button confirms the copy.',
  pre: ['Account `e2e-tests` signed in', 'Browser with clipboard permission'],
  passos: ['Open Get started', 'Click "OpenTelemetry Collector"', 'Click "Copy" on the code block', 'Read the clipboard', 'Check the "Copied" label and the return to "Copy"'],
  entrada: '- Method `collector`',
  esperado: ['Clipboard == code block text', 'Label changes to "Copied" and goes back to "Copy" in ~1.5 s'],
}, async (f) => {
  await f.signIn();
  const t = await f.desk('/setup');
  await t.page.browserContext().overridePermissions(CFG.url, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
  await t.click('OpenTelemetry Collector', { within: '#main' });
  const shown = await t.page.evaluate(() => document.querySelector('#main .codeblock pre')?.innerText || '');
  await t.page.evaluate(() => document.querySelector('#main .codeblock button.copy')?.click());
  await sleep(300);
  const label = await t.page.evaluate(() => document.querySelector('#main .codeblock button.copy')?.innerText.trim());
  f.ui('button confirms "Copied"', label === 'Copied', label);
  await t.shot('copiado', { selector: '#main .codeblock' }, '"Copied" button after the click');
  const clip = await t.page.evaluate(() => navigator.clipboard.readText()).catch((e) => `error: ${e.message}`);
  f.ui('clipboard == snippet shown', clip.trim() === shown.trim() && clip.includes('otlphttp/nochaos'), `${clip.length} vs ${shown.length} chars`);
  await sleep(1800);
  const back = await t.page.evaluate(() => document.querySelector('#main .codeblock button.copy')?.innerText.trim());
  f.ui('label goes back to "Copy"', back === 'Copy', back);
  t.clean();
});
