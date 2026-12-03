// AI > Prices and budget, scenario 03: a monthly budget below the month's spend makes the LLM
// overview show "Over budget"; clearing the budget removes the card.
import { scenario } from '../../../lib/scenario.mjs';
import { name } from '../../../lib/data.mjs';
import { calls, send, usd, waitOverview } from '../../_data.mjs';

const svc = name('orcamento');
let saved = false;
async function savedNotice(t) {
  // The "Saved." notice is SettingsForm state; the reload after saving changes the form key (LlmPrices.jsx) and remounts it.
  const end = Date.now() + 8000; let ok = false;
  while (Date.now() < end && !ok) { ok = (await t.text()).includes('Saved. The AI pages use it'); if (!ok) await new Promise((r) => setTimeout(r, 200)); }
  saved = ok;
  return ok;
}
const CALL = { model: 'claude-opus-5-5', input: 100000, output: 10000 };
await scenario(import.meta.url, {
  title: 'AI > Prices and budget: exceeded monthly budget shows in the overview',
  objetivo: 'Whoever sets an LLM spend cap sees in the overview the month so far against the budget and a clear warning once it is exceeded; removing the budget goes back to the default (no card).',
  pre: ['Account `e2e-tests` signed in (owner), module `llm` on', 'Key in the `qa-scn` environment', 'The account AI settings are restored at the end'],
  passos: ['Send 1 `claude-opus-5-5` call (100,000 / 10,000 tokens, $0.60) under `qa-s-<RUN>-orcamento`', 'In Prices and budget, type `0.5` in "Monthly budget" and click "Save settings"', 'Open the LLM overview filtered by the service', 'Check the "Budget this month" card', 'Go back, clear the budget and save', 'Check that the card disappears'],
  entrada: '- 1 x `claude-opus-5-5`: 100,000 / 10,000 tokens (list $4 / $20) = $0.60\n- Budget: $0.50 per month',
  esperado: ['"Saved. The AI pages use it from their next refresh."', 'API: budget.monthly_usd 0.5 and spent_usd >= 0.60', 'Card: "<spend> of $0.50" and "Over budget: <spend> spent of $0.50." in red', 'No budget: "Budget this month" card absent; API budget null'],
}, async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const before = (await c.get('/api/llm/settings')).json?.settings;
  f.info('settings before', JSON.stringify(before));
  f.onCleanup(() => c.put('/api/llm/settings', before));
  await send(f, c, key, svc, calls([CALL]));
  await waitOverview(c, `service=${svc}&range=15m&env=${key.environment}`, 1);
  // The budget card covers the month in the environment; with a service or model filter the API does not compute it (api/llm.go:127).
  const q = `range=15m&env=${key.environment}`;

  const t = await f.desk('/llm-prices');
  await t.type('e.g. 2000', '0.5');
  await t.click('Save settings', { within: '#main' });
  await savedNotice(t);
  const st = (await c.get('/api/llm/settings')).json?.settings;
  if (!f.uxc('"Saved." notice shows after saving', saved, saved ? '' : 'no notice within 8 s, setting stored') && st?.monthly_budget_usd === 0.5) {
    f.bug({ sev: 'low', title: 'Prices and budget: "Save settings" gives no confirmation (the "Saved." notice disappears at once)', detail: 'On save, SettingsForm sets saved=true and calls onSaved -> data.reload(); the form has key={JSON.stringify(data.data.settings)} (apps/portal/src/pages/LlmPrices.jsx), so with the new settings the key changes, the form remounts and the "saved" state is lost. The user sees no confirmation at all (the save does happen).' });
  }
  f.check('API: budget 0.5 stored, the rest unchanged', st?.monthly_budget_usd === 0.5 && st.loop_tool_calls === before.loop_tool_calls && st.attribution === before.attribution, JSON.stringify(st));

  const b = (await c.get(`/api/llm/overview?${q}`)).json?.budget;
  f.check('API: budget 0.5 and month spend >= 0.60 (includes the call)', b?.monthly_usd === 0.5 && b.spent_usd >= 0.6 - 1e-9, JSON.stringify(b));
  await t.open(`/llm?${q}`);
  await t.see('Budget this month');
  // The month's spend is shared by the whole environment and priced with the catalog at query time: scenarios
  // running in parallel add calls and set/remove custom prices (01, 02), so it can move between two reads.
  // Accept the spend the API reported just before or just after reading the card.
  const spend = async () => usd((await c.get(`/api/llm/overview?${q}`)).json?.budget?.spent_usd);
  const s1 = await spend();
  const card = await t.page.evaluate(() => [...document.querySelectorAll('#main section')].find((s) => s.innerText.includes('Budget this month'))?.innerText.replace(/\s+/g, ' ') || '');
  const s2 = await spend();
  const shown = [s1, s2].find((v) => card.includes(`${v} of $0.50`)) || s2;
  const msg = `Over budget: ${shown} spent of ${usd(0.5)}.`;
  f.ui(`card shows "${shown} of $0.50" (API month spend: ${s1 === s2 ? s1 : `${s1} then ${s2}`})`, card.includes(`${shown} of $0.50`), card.slice(0, 200));
  f.ui(`card warns "${msg}"`, card.includes(msg), card.slice(0, 200));
  const red = await t.page.evaluate(() => [...document.querySelectorAll('#main .badge')].find((x) => x.innerText.startsWith('Over budget'))?.className || '');
  f.ui('over-budget warning in red (error badge)', /error/.test(red), red);
  await t.shot('estourado', { text: 'Budget this month' }, 'Monthly budget exceeded');
  await t.click('Change', { within: '#main' });
  t.expectUrl(/\/llm-prices/);

  await t.type('e.g. 2000', '');
  await t.click('Save settings', { within: '#main' });
  await new Promise((r) => setTimeout(r, 2500));
  const st2 = (await c.get('/api/llm/settings')).json?.settings;
  f.check('API: budget 0 (no budget)', st2?.monthly_budget_usd === 0, JSON.stringify(st2));
  await t.open(`/llm?${q}`);
  await t.see('Spend in the range');
  await t.notSee('Budget this month', { label: 'with no budget, the card disappears' });
  t.clean();
});
