import { ArrowDown, ArrowUp, Funnel, Play, Plus, Trash2 } from '../components/icons.jsx';
import { useState } from 'react';
import { api } from '../api.js';
import { EnvPicker, TimePicker } from '../components/pickers.jsx';
import { Page } from '../components/Shell.jsx';
import { Card, CodeBlock, Empty, ErrorText, Field, Loading, PageHeader } from '../components/ui.jsx';
import { useFilters } from '../lib/context.jsx';
import { funnelBars, funnelQueryText, move } from '../lib/gaps.js';
import { usePref } from '../lib/prefs.js';

const STARTER = {
  field: 'user_id',
  where: '',
  steps: [
    { name: 'Visited', where: "type = 'page.view'" },
    { name: 'Added to cart', where: "type = 'cart.add'" },
    { name: 'Started checkout', where: "type = 'checkout.started'" },
    { name: 'Purchased', where: "type = 'checkout.completed'" },
  ],
};

/**
 * Funnel builder (module analytics): steps over business events, counted
 * per user or session in order (Mixpanel, Amplitude and New Relic funnels).
 * It runs funnel() of the query language, so any panel can show the same.
 */
export default function Funnels() {
  const { range, env } = useFilters();
  const [saved, setSaved] = usePref('oop-ui:funnel', STARTER);
  const [f, setF] = useState(saved);
  const [res, setRes] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const setStep = (i, patch) => setF({ ...f, steps: f.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      setRes(await api.funnel({ ...f, range, env }));
      setSaved(f);
    } catch (x) { setErr(x); setRes(null); }
    setBusy(false);
  };
  const bars = funnelBars(res);
  const overall = bars.length > 1 && bars[0].count > 0 ? (bars[bars.length - 1].count / bars[0].count) * 100 : null;
  return (
    <Page crumbs={[['Events', '/events'], ['Funnels']]} actions={<><EnvPicker /><TimePicker /></>}>
      <PageHeader title="Funnels"
        subtitle="How many users (or sessions, orders...) went through each step, in order, within the time range. Each step is a condition over your business events." />
      <div className="db-editor">
        <Card title="Steps" className="db-editor-form" actions={<button className="btn primary" disabled={busy} onClick={run}><Play />{busy ? 'Running' : 'Run'}</button>}>
          <div className="fn-scope">
            <label className="fn-field">
              <span className="fn-label">Counted per</span>
              <input className="input mono" value={f.field} onChange={(e) => setF({ ...f, field: e.target.value })} />
              <span className="fn-hint">The event field that identifies who walks the funnel</span>
            </label>
            <label className="fn-field">
              <span className="fn-label">Only events where <span className="subtle">(optional)</span></span>
              <input className="input mono" placeholder="country = 'BR'" value={f.where} onChange={(e) => setF({ ...f, where: e.target.value })} />
              <span className="fn-hint">A filter applied to every step</span>
            </label>
          </div>
          <div className="fn-steps" role="list" aria-label="Funnel steps">
            <div className="fn-step fn-head" aria-hidden="true"><span /><span>Step</span><span>Condition</span><span /></div>
            {f.steps.map((s, i) => (
              <div key={i} className="fn-step" role="listitem">
                <span className="fn-num num">{i + 1}</span>
                <input className="input" aria-label={`Name of step ${i + 1}`} placeholder={`Step ${i + 1}`} value={s.name} onChange={(e) => setStep(i, { name: e.target.value })} />
                <input className="input mono" aria-label={`Condition of step ${i + 1}`} placeholder="type = 'cart.add'" value={s.where} onChange={(e) => setStep(i, { where: e.target.value })}
                  onKeyDown={(e) => e.key === 'Enter' && run()} />
                <span className="fn-actions">
                  <button type="button" className="btn icon" title="Move up" aria-label={`Move step ${i + 1} up`} disabled={i === 0} onClick={() => setF({ ...f, steps: move(f.steps, i, -1) })}><ArrowUp /></button>
                  <button type="button" className="btn icon" title="Move down" aria-label={`Move step ${i + 1} down`} disabled={i === f.steps.length - 1} onClick={() => setF({ ...f, steps: move(f.steps, i, 1) })}><ArrowDown /></button>
                  <button type="button" className="btn icon" title="Remove step" aria-label={`Remove step ${i + 1}`} disabled={f.steps.length <= 2} onClick={() => setF({ ...f, steps: f.steps.filter((_, j) => j !== i) })}><Trash2 /></button>
                </span>
              </div>
            ))}
            <button type="button" className="fn-add" disabled={f.steps.length >= 10} onClick={() => setF({ ...f, steps: [...f.steps, { name: '', where: '' }] })}>
              <Plus />Add step <span className="subtle small">({f.steps.length} of 10)</span>
            </button>
          </div>
          <details className="db-help" style={{ marginTop: 12 }}><summary>As a query (use it in a dashboard panel)</summary><CodeBlock>{funnelQueryText(f)}</CodeBlock></details>
        </Card>
        <div className="db-editor-preview">
          <Card title="Conversion" hint={overall === null ? undefined : `${overall.toFixed(1)}% from first to last step`}>
            <ErrorText error={err} />
            {busy && !res ? <Loading rows={4} /> : !res ? (
              <Empty icon={Funnel} title="Run the funnel to see the conversion">The steps above follow a sample shop journey; change them to your own events.</Empty>
            ) : bars.every((b) => b.count === 0) ? <span className="subtle small">No one reached the first step in the range.</span> : (
              <div className="db-funnel">{bars.map((b) => (
                <div key={b.step} className="db-funnel-step">
                  <span className="db-funnel-name ellipsis">{b.step}</span>
                  <span className="db-bar-track"><span className="db-bar-fill" style={{ width: `${Math.max(1, b.share * 100)}%` }} /></span>
                  <span className="num small">{b.count.toLocaleString()}</span>
                  <span className="subtle small num" style={{ minWidth: 120, textAlign: 'right' }}>
                    {b.ofPrev === null ? `${b.ofFirst ?? 0}%` : `${b.ofPrev ?? 0}% kept, ${b.dropped.toLocaleString()} left`}
                  </span>
                </div>
              ))}</div>
            )}
            {res && <p className="subtle small" style={{ marginTop: 8 }}>{res.elapsed_ms} ms</p>}
          </Card>
        </div>
      </div>
    </Page>
  );
}
