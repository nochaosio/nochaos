import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { Coins, Pencil, Plus, Save, Search, Trash2, Undo2, Wallet } from '../components/icons.jsx';
import { Page } from '../components/Shell.jsx';
import { Banner, Card, Empty, ErrorText, Field, Loading, PageHeader, Segmented } from '../components/ui.jsx';
import { useMe } from '../lib/context.jsx';
import { useAsync } from '../lib/hooks.js';
import {
  ATTRIBUTION_KEY, filterPrices, joinAttribution, parsePrice, perMillion, priceForm, providerLabel, splitAttribution,
} from '../lib/llm.js';
import { can, readOnlyReason } from '../lib/roles.js';


// justSaved comes from the parent: the form is remounted (key) after the reload that follows a save.
function SettingsForm({ initial, ro, roReason, onSaved, justSaved = false }) {
  const a = splitAttribution(initial.attribution);
  const [scope, setScope] = useState(a.scope);
  const [key, setKey] = useState(a.key);
  const [budget, setBudget] = useState(initial.monthly_budget_usd ? String(initial.monthly_budget_usd) : '');
  const [loop, setLoop] = useState(String(initial.loop_tool_calls));
  const [runaway, setRunaway] = useState(String(initial.runaway_calls));
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const keyBad = key.trim() !== '' && !ATTRIBUTION_KEY.test(key.trim());

  const save = async (e) => {
    e.preventDefault();
    setErr(null);
    setSaved(false);
    setBusy(true);
    try {
      await api.saveLlmSettings({
        attribution: joinAttribution(scope, key),
        monthly_budget_usd: budget.trim() === '' ? 0 : Number(budget.replace(',', '.')),
        loop_tool_calls: Number(loop),
        runaway_calls: Number(runaway),
      });
      setSaved(true);
      onSaved();
    } catch (x) { setErr(x); } finally { setBusy(false); }
  };

  return (
    <form onSubmit={save} className="stack">
      <div className="grid g2" style={{ alignItems: 'start' }}>
        <Field label="Charge costs back by" hint="The attribute that says who a call is for: a team, a product, a customer. Set it in your code on each GenAI span (span) or once per service (resource). Empty: no chargeback table.">
          <div className="row" style={{ gap: 8 }}>
            <Segmented value={scope} onChange={setScope} options={[['span', 'Span'], ['resource', 'Resource']]} disabled={() => ro} />
            <input className="input mono" placeholder="app.team" value={key} maxLength={100} disabled={ro} onChange={(e) => setKey(e.target.value)} />
          </div>
          {keyBad && <div className="small" style={{ color: 'var(--error)' }}>Letters, digits, dots, dashes, underscores and slashes only.</div>}
        </Field>
        <Field label="Monthly budget (US dollars)" hint="The LLM overview shows the month so far and where it is heading. Empty: no budget. For a notification, add an AI alert on cost.">
          <input className="input" inputMode="decimal" placeholder="e.g. 2000" value={budget} disabled={ro} onChange={(e) => setBudget(e.target.value)} style={{ maxWidth: 200 }} />
        </Field>
        <Field label="A loop is one tool called at least" hint="times in one trace (2 to 1000).">
          <input className="input" type="number" min={2} max={1000} value={loop} disabled={ro} onChange={(e) => setLoop(e.target.value)} style={{ maxWidth: 120 }} />
        </Field>
        <Field label="A runaway run makes at least" hint="model calls in one trace (2 to 10000).">
          <input className="input" type="number" min={2} max={10000} value={runaway} disabled={ro} onChange={(e) => setRunaway(e.target.value)} style={{ maxWidth: 120 }} />
        </Field>
      </div>
      <ErrorText error={err} />
      {(saved || justSaved) && <Banner kind="ok">Saved. The AI pages use it from their next refresh.</Banner>}
      <div className="row"><button className="btn primary" disabled={ro || busy || keyBad} title={roReason || undefined}><Save />Save settings</button></div>
    </form>
  );
}

function PriceForm({ initial, onDone, onCancel }) {
  const [f, setF] = useState(priceForm(initial));
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const parsed = parsePrice(f);
  const save = async (e) => {
    e.preventDefault();
    if (parsed.error) return;
    setBusy(true);
    setErr(null);
    try {
      await api.saveLlmPrice(parsed.price);
      onDone(parsed.price.model);
    } catch (x) { setErr(x); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={save} className="stack">
      <div className="grid g3" style={{ alignItems: 'start' }}>
        <Field label="Model" hint="An id or a prefix: my-finetune, or claude-sonnet for every Sonnet.">
          <input className="input mono" value={f.model} onChange={set('model')} placeholder="e.g. llama-3.3-70b" required />
        </Field>
        <Field label="Provider (optional)">
          <input className="input" value={f.provider} onChange={set('provider')} placeholder="e.g. self-hosted" />
        </Field>
        <div />
        <Field label="Input, per million tokens"><input className="input" inputMode="decimal" value={f.input} onChange={set('input')} placeholder="0.00" /></Field>
        <Field label="Output, per million tokens"><input className="input" inputMode="decimal" value={f.output} onChange={set('output')} placeholder="0.00" /></Field>
        <div />
        <Field label="Cache read (optional)" hint="Empty: same as input."><input className="input" inputMode="decimal" value={f.cache_read} onChange={set('cache_read')} /></Field>
        <Field label="Cache write (optional)" hint="Empty: same as input."><input className="input" inputMode="decimal" value={f.cache_write} onChange={set('cache_write')} /></Field>
      </div>
      {parsed.error && (f.model || f.input || f.output) && <span className="small subtle">{parsed.error}</span>}
      <ErrorText error={err} />
      <div className="row" style={{ gap: 8 }}>
        <button className="btn primary" disabled={busy || !!parsed.error}><Save />Save price</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/** Prices and budget: the price catalog, the budget, chargeback and the run thresholds. */
export default function LlmPrices() {
  const [settingsSaved, setSettingsSaved] = useState(false);
  const { me } = useMe();
  const data = useAsync(() => api.llmSettings(), []);
  const [form, setForm] = useState(null); // null closed, {} new, price = edit
  const [q, setQ] = useState('');
  const [mine, setMine] = useState(false);
  const [notice, setNotice] = useState(null);
  const [err, setErr] = useState(null);
  const ro = !can(me, 'admin');
  const roReason = readOnlyReason(me, 'admin');
  const prices = data.data?.prices || [];
  const rows = useMemo(() => filterPrices(prices, q, mine), [prices, q, mine]);
  const custom = prices.filter((p) => p.custom).length;
  useEffect(() => { if (notice) { const t = setTimeout(() => setNotice(null), 5000); return () => clearTimeout(t); } return undefined; }, [notice]);

  const revert = async (p) => {
    if (!window.confirm(`Remove your price for "${p.model}"? It goes back to the list price, if there is one.`)) return;
    setErr(null);
    try {
      await api.deleteLlmPrice(p.model);
      setNotice(`Your price for ${p.model} was removed.`);
      data.reload();
    } catch (x) { setErr(x); }
  };

  return (
    <Page crumbs={[['AI', '/llm'], ['Prices and budget']]}>
      <PageHeader title="Prices and budget"
        subtitle={<><p>How calls are priced, the monthly budget, who costs are charged back to, and when a run counts as a loop or a runaway. Prices only change how usage is shown: nothing is billed by nochaos.</p><p>Prices are US dollars per million tokens. A model id matches the longest entry it starts with, so claude-sonnet-5-5-20261001 uses claude-sonnet-5-5; your entries win over list prices, even shorter ones. Batch, priority and regional prices differ: set the ones you pay.</p></>}
        actions={<button className="btn primary" disabled={ro} title={roReason || undefined} onClick={() => { setNotice(null); setForm({}); }}><Plus />Add a price</button>} />
      <ErrorText error={data.error || err} />
      {notice && <div style={{ marginBottom: 16 }}><Banner kind="ok">{notice}</Banner></div>}
      {data.loading && !data.data ? <Loading rows={8} /> : data.data && (
        <div className="stack">
          <Card title="Settings" hint={ro ? roReason : undefined}>
            <SettingsForm key={JSON.stringify(data.data.settings)} initial={data.data.settings} ro={ro} roReason={roReason} justSaved={settingsSaved} onSaved={() => { setSettingsSaved(true); data.reload(); }} />
          </Card>

          {form && (
            <Card title={form.model ? `Price of ${form.model}` : 'New price'}>
              <PriceForm initial={form} onCancel={() => setForm(null)} onDone={(m) => { setForm(null); setNotice(`Price of ${m} saved. Costs use it from the next refresh.`); data.reload(); }} />
            </Card>
          )}

          <Card tight
            title={<span className="row" style={{ gap: 10 }}><Coins size={16} />Price catalog<span className="subtle small" style={{ fontWeight: 400 }}>{custom} of your own, list prices as of {data.data.prices_as_of}</span></span>}
            actions={<div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <Segmented value={mine ? 'mine' : 'all'} onChange={(v) => setMine(v === 'mine')} options={[['all', 'All'], ['mine', 'Your prices']]} />
              <div className="input-icon" style={{ width: 220 }}><Search /><input className="input" placeholder="Model or provider" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            </div>}>
            {rows.length === 0 ? <Empty icon={Wallet} title={mine ? 'No prices of your own yet' : 'No model matches'}>Add one for a fine-tuned or self-hosted model, or to use a negotiated discount.</Empty> : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th className="first">Model</th><th>Provider</th>
                      <th className="right">Input</th><th className="right">Output</th><th className="right">Cache read</th><th className="right">Cache write</th>
                      <th className="right last">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((p) => (
                      <tr key={`${p.custom}-${p.model}`}>
                        <td className="first">
                          <span className="mono strong">{p.model}</span>
                          {p.custom && <span className="badge brand" style={{ marginLeft: 8 }}>yours</span>}
                        </td>
                        <td>{providerLabel(p.provider)}</td>
                        <td className="right num">{perMillion(p.input)}</td>
                        <td className="right num">{perMillion(p.output)}</td>
                        <td className="right num">{p.cache_read == null ? <span className="subtle">as input</span> : perMillion(p.cache_read)}</td>
                        <td className="right num">{p.cache_write == null ? <span className="subtle">as input</span> : perMillion(p.cache_write)}</td>
                        <td className="right last">
                          <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                            <button className="btn sm icon" title={p.custom ? 'Edit' : 'Set your own price'} disabled={ro} onClick={() => { setNotice(null); setForm(p); window.scrollTo({ top: 0, behavior: 'smooth' }); }}><Pencil /></button>
                            {p.custom && <button className="btn sm icon danger" title={p.replaces_list ? 'Back to the list price' : 'Remove your price'} disabled={ro} onClick={() => revert(p)}>{p.replaces_list ? <Undo2 /> : <Trash2 />}</button>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}
    </Page>
  );
}
