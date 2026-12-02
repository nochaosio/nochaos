// Settings > Notifications, scenario 03: pausing and resuming a channel changes the status and the active
// count; deleting asks for confirmation and removes it.
import { scenario } from '../../../lib/scenario.mjs';
import { name, until } from '../../../lib/data.mjs';
import { acceptDialogs, channels, cleanupByName, fakeDiscord, row, rowClick } from '../_data.mjs';

const ch = name('discord-ops');
const hint = (t) => t.page.evaluate(() => [...document.querySelectorAll('#main section, #main .card')].find((s) => /^\s*Channels/.test(s.innerText))?.innerText.match(/(\d+) active/)?.[1]);
await scenario(import.meta.url, {
  title: 'Settings > Notifications: pause, resume and delete a channel',
  objetivo: 'During maintenance, the admin pauses the channel (it stops receiving without losing its configuration), resumes it later and, when it is no longer needed, deletes it with confirmation.',
  pre: ['Account `e2e-tests` with an admin session'],
  passos: ['Create a Discord channel through the API (well-formed fake URL), warning and above, all environments', 'Open Settings > Notifications and check the row', 'Click "Pause"', 'Click "Resume"', 'Click the trash button and confirm'],
  entrada: '- `{ kind: "discord", name: "qa-s-<RUN>-discord-ops", min_severity: "warning", environment: "" }`',
  esperado: ['Row with Discord, "Warning and critical", "All environments", Active, "Nothing sent yet"', 'Pause: Paused badge, button turns into Resume, "N active" drops by 1, API enabled=false', 'Resume: Active, API enabled=true', 'Delete: row disappears, API without the channel'],
}, async (f) => {
  const c = await f.signIn();
  cleanupByName(f, c, ch);
  const cr = await c.post('/api/notification-channels', { kind: 'discord', name: ch, url: fakeDiscord(), min_severity: 'warning', environment: '' });
  f.check('create Discord channel through the API', cr.status === 201, `HTTP ${cr.status} ${cr.json?.error || ''}`);
  const id = cr.json?.id;
  const t = await f.desk('/notifications');
  acceptDialogs(t.page);
  await t.see(ch);
  let r = await row(t, ch);
  f.ui('row: Discord, Warning and critical, All environments, Active, Nothing sent yet', /Discord/.test(r) && /Warning and critical/.test(r) && /All environments/.test(r) && /Active/.test(r) && /Nothing sent yet/.test(r), r.slice(0, 220));
  const a0 = Number(await hint(t));
  f.ui('click "Pause"', await rowClick(t, ch, 'Pause'));
  const p = await until(async () => ({ done: (await channels(c)).find((x) => x.id === id)?.enabled === false }), { timeout: 15000, every: 1000 });
  f.check('API: enabled=false', p.done);
  await new Promise((x) => setTimeout(x, 1500));
  r = await row(t, ch);
  f.ui('row: Paused and Resume button', /Paused/.test(r) && /Resume/.test(r), r.slice(0, 200));
  const a1 = Number(await hint(t));
  f.ui('"N active" count drops by 1', a1 === a0 - 1, `${a0} -> ${a1}`);
  await t.shot('pausado', { selector: '#main table' }, 'Paused channel');
  f.ui('click "Resume"', await rowClick(t, ch, 'Resume'));
  const q = await until(async () => ({ done: (await channels(c)).find((x) => x.id === id)?.enabled === true }), { timeout: 15000, every: 1000 });
  f.check('API: enabled=true', q.done);
  await new Promise((x) => setTimeout(x, 1500));
  r = await row(t, ch);
  f.ui('row: Active and Pause button', /Active/.test(r) && /Pause/.test(r), r.slice(0, 200));
  f.ui('click the trash button (confirm accepted)', await rowClick(t, ch, `Delete ${ch}`));
  await t.notSee(ch, { label: 'row disappears after deleting' });
  f.check('API: channel deleted', !(await channels(c)).some((x) => x.id === id));
  t.clean();
});
