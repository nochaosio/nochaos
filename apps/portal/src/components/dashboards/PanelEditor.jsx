import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api.js';
import { ADVANCED_EXAMPLES, EXAMPLES, OQL_ADVANCED, OQL_HELP } from '../../lib/boards.js';
import { useAsync, useDebounced } from '../../lib/hooks.js';
import { formulaError } from '../../lib/formula.js';
import { isRowsOQL, isTimeViz, panelQueries, REFS, suggestTitle, withQueries } from '../../lib/panels.js';
import { ArrowRight, FunctionIcon, Plus, Sparkles, X } from '../icons.jsx';
import { EnvPicker, TimePicker } from '../pickers.jsx';
import { Tip, useModuleOn } from '../ui.jsx';
import Popover from '../Popover.jsx';
import { PanelBody } from './Panel.jsx';
import { QueryRow } from './QueryEditor.jsx';
import usePanelData from './usePanelData.js';
import { FieldOptions, Section, vizChoices, VizPicker, VizSettings } from './VizOptions.jsx';

const SOURCES = [['metrics', 'Metrics'], ['logs', 'Logs'], ['spans', 'Spans'], ['events', 'Events']];

function useWide() {
  const q = '(min-width: 1100px)';
  const [on, setOn] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const f = () => setOn(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  return on;
}

/**
 * Full-screen editor of one panel: the live preview on top, the queries
 * (builder or code, A B C and a formula) under it, the visualization and
 * its options on the side (tabs on narrow screens). Apply hands the panel
 * back to the dashboard draft; Escape or Discard leaves it unchanged.
 */
export default function PanelEditor({ initial, ctx, onApply, onClose }) {
  const analyticsOn = useModuleOn('analytics');
  const wide = useWide();
  const [p, setP] = useState(() => ({ ...initial }));
  const [tab, setTab] = useState('query');
  const [side, setSide] = useState('viz');
  const set = (patch) => setP((x) => {
    const next = { ...x, ...patch };
    for (const k of Object.keys(patch)) if (patch[k] === undefined) delete next[k];
    return next;
  });
  const isText = p.source === 'text' || p.viz === 'text';
  const queries = panelQueries(p);
  const setQueries = (list) => setP((x) => withQueries(x, list));
  const metricNames = useAsync(() => (p.source === 'metrics' ? api.metricLabels({ label: '__name__', range: ctx.range }).catch(() => ({ values: [] })) : Promise.resolve({ values: [] })), [p.source, ctx.range]);

  // The preview reads queries after a short pause, the look at once.
  const dq = useDebounced(JSON.stringify({ q: p.queries, query: p.query, legend: p.legend, formula: p.formula, fl: p.formula_legend, text: p.text }), 450);
  const preview = useMemo(() => {
    const d = JSON.parse(dq);
    return { ...p, queries: d.q, query: d.query, legend: d.legend, formula: d.formula, formula_legend: d.fl, text: d.text };
  }, [p, dq]);
  const data = usePanelData(preview, ctx);
  const seriesNames = useMemo(() => [...new Set((data.data?.series || []).map((s) => s.name))], [data.data]);

  const suggestion = isText ? '' : suggestTitle(p);
  const rows = !isText && p.source !== 'metrics' && isRowsOQL(queries[0]?.query);
  const choices = vizChoices({ source: p.source, rows, analyticsOn });
  const fErr = formulaError(p.formula || '', queries.map((q) => q.ref));

  const pickSource = (source) => {
    if (source === p.source) return;
    const [, query, extra] = EXAMPLES[source]?.[0] || [];
    const viz = ['text', 'list', 'funnel'].includes(p.viz) ? 'line' : p.viz;
    setP((x) => {
      const next = { ...x, source, viz, query: source === 'metrics' ? '' : query || '', legend: '' };
      delete next.queries;
      delete next.formula;
      delete next.formula_legend;
      delete next.text;
      return next;
    });
    if (extra === 'list') set({ viz: 'list' });
  };
  const pickViz = (viz) => {
    if (viz === 'text') {
      set({ viz: 'text', source: 'text', text: p.text || '## Notes\nWhat this dashboard is for, who owns it, and the runbook link.' });
      return;
    }
    if (isText) {
      setP((x) => ({ ...x, viz, source: 'logs', query: EXAMPLES.logs[0][1], text: undefined }));
      return;
    }
    const patch = { viz };
    if (viz === 'number' && !p.options) patch.options = { sparkline: true };
    set(patch);
  };
  const useExample = ([, q, extra]) => {
    let viz = extra === 'funnel' || extra === 'list' ? extra : ['funnel', 'list'].includes(p.viz) ? 'line' : p.viz;
    // A logs, spans or events answer without TIMESERIES is a table or a value.
    if (p.source !== 'metrics' && viz === p.viz && isTimeViz(viz) && !/\btimeseries\b/i.test(q)) viz = /\b(by|facet)\b/i.test(q) ? 'table' : 'number';
    setP((x) => {
      const next = { ...x, query: q, legend: p.source === 'metrics' ? extra || '' : '', viz };
      delete next.queries;
      delete next.formula;
      return next;
    });
  };
  const apply = () => {
    const title = (p.title || '').trim() || suggestion || (isText ? '' : 'Untitled panel');
    const out = { ...p, title };
    if (isText) { out.source = 'text'; out.viz = 'text'; out.query = ''; delete out.queries; }
    if (rows && !['list', 'table'].includes(out.viz)) out.viz = 'list';
    if (!out.formula?.trim()) { delete out.formula; delete out.formula_legend; }
    onApply(out);
  };

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.menu.floating')) { e.preventDefault(); onClose(); }
      if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); apply(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const examples = [...(EXAMPLES[p.source] || []), ...(analyticsOn ? ADVANCED_EXAMPLES[p.source] || [] : [])];
  const querySection = isText ? (
    <div className="pe-queries">
      <textarea className="input pe-markdown" rows={14} maxLength={8000} value={p.text || ''} onChange={(e) => set({ text: e.target.value })} aria-label="Markdown" />
    </div>
  ) : (
    <div className="pe-queries">
      <div className="pe-qhead">
        <div className="segmented" role="group" aria-label="Data source">
          {SOURCES.map(([v, l]) => <button key={v} type="button" className={p.source === v ? 'on' : ''} onClick={() => pickSource(v)}>{l}</button>)}
        </div>
        <span className="grow" />
        {examples.length > 0 && (
          <Popover width={340} label="Examples" trigger={(t) => <button {...t} className="btn sm"><Sparkles />Examples</button>}>
            <div className="menu-label">Examples</div>
            {examples.map((ex) => <button key={ex[0]} type="button" onClick={() => useExample(ex)}><span>{ex[0]}</span></button>)}
          </Popover>
        )}
        {p.source !== 'metrics' && (
          <Tip label="Query language" width={560} align="end"><pre className="pe-help">{analyticsOn ? `${OQL_HELP}\n\n${OQL_ADVANCED}` : OQL_HELP}</pre></Tip>
        )}
      </div>
      {queries.map((q, i) => (
        <QueryRow key={`${p.source}-${q.ref}`} source={p.source} q={q} metricNames={metricNames.data?.values || []} range={ctx.range}
          canRemove={queries.length > 1}
          onRun={() => setP((x) => ({ ...x }))}
          onChange={(nq) => setQueries(queries.map((x, j) => (j === i ? nq : x)))}
          onRemove={() => setQueries(queries.filter((_, j) => j !== i))} />
      ))}
      <div className="pe-qfoot">
        {queries.length < REFS.length && !rows && p.viz !== 'funnel' && (
          <button type="button" className="btn sm" onClick={() => setQueries([...queries, { ref: REFS[queries.length], query: '', legend: queries[0]?.legend || '' }])}><Plus />Query</button>
        )}
        {!rows && p.viz !== 'funnel' && (p.formula !== undefined || queries.length > 1) && (
          <div className={`pe-formula${fErr ? ' bad' : ''}`}>
            <FunctionIcon />
            <input className="input mono" placeholder="Formula, e.g. A / B * 100" value={p.formula || ''} maxLength={200} aria-label="Formula"
              onChange={(e) => set({ formula: e.target.value.toUpperCase() })} />
            <input className="input" placeholder="Formula name" value={p.formula_legend || ''} maxLength={120} aria-label="Formula name" onChange={(e) => set({ formula_legend: e.target.value || undefined })} />
            {fErr && <span className="pe-err small">{fErr}</span>}
            <Tip label="About formulas">A formula combines the queries by letter: A / B * 100 gives a percentage. Series are paired by name; a query with a single series applies to every series of the other. Hide A and B with the eye to draw only the formula.</Tip>
          </div>
        )}
        {!rows && p.viz !== 'funnel' && p.formula === undefined && queries.length === 1 && (
          <button type="button" className="btn sm ghost" onClick={() => set({ formula: '' })}><FunctionIcon />Formula</button>
        )}
      </div>
    </div>
  );
  const vizSection = (
    <div className="pe-side-body">
      <Section title="Visualization"><VizPicker value={isText ? 'text' : p.viz} onChange={pickViz} choices={choices} /></Section>
      {!isText && <VizSettings p={p} set={set} />}
    </div>
  );
  const optionsSection = isText ? <div className="pe-side-body"><p className="subtle small">A text panel has no data options.</p></div> : (
    <div className="pe-side-body"><FieldOptions p={p} set={set} seriesNames={seriesNames} /></div>
  );

  return (
    <div className="pe" role="dialog" aria-modal="true" aria-label="Edit panel">
      <header className="pe-head">
        <button type="button" className="btn icon" title="Discard changes (Esc)" onClick={onClose}><X /></button>
        <div className="pe-title">
          <input className="input" value={p.title || ''} maxLength={120} placeholder={suggestion || (isText ? 'Title (optional)' : 'Panel title')} aria-label="Panel title"
            onChange={(e) => set({ title: e.target.value })} />
          {suggestion && !p.title && <button type="button" className="btn sm ghost" title="Use the suggested title" onClick={() => set({ title: suggestion })}><Sparkles />Use</button>}
        </div>
        <span className="grow" />
        <div className="pe-pickers"><EnvPicker /><TimePicker /></div>
        <button type="button" className="btn" onClick={onClose}>Discard</button>
        <button type="button" className="btn primary" disabled={!isText && !queries.some((q) => q.query.trim()) || !!fErr} onClick={apply}>Apply<ArrowRight /></button>
      </header>
      <div className={`pe-body${wide ? ' wide' : ''}`}>
        <div className="pe-main">
          <div className="pe-preview">
            <div className={`dp viz-${preview.viz}`}>
              <header className="dp-head"><span className="dp-title ellipsis">{p.title || suggestion || (isText ? '' : 'Untitled panel')}</span>{data.loading && data.data && <span className="dp-busy" />}</header>
              <div className="dp-body"><PanelBody panel={preview} data={data} ctx={ctx} /></div>
            </div>
          </div>
          {data.error && <div className="pe-error">{data.error.message}</div>}
          {!wide && (
            <div className="pe-tabs" role="tablist">
              {[['query', 'Query'], ['viz', 'Visualization'], ['options', 'Options']].map(([k, l]) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
              ))}
            </div>
          )}
          {(wide || tab === 'query') && querySection}
          {!wide && tab === 'viz' && vizSection}
          {!wide && tab === 'options' && optionsSection}
        </div>
        {wide && (
          <aside className="pe-side">
            <div className="pe-tabs" role="tablist">
              {[['viz', 'Visualization'], ['options', 'Options']].map(([k, l]) => (
                <button key={k} type="button" role="tab" aria-selected={side === k} className={side === k ? 'on' : ''} onClick={() => setSide(k)}>{l}</button>
              ))}
            </div>
            {side === 'viz' ? vizSection : optionsSection}
          </aside>
        )}
      </div>
    </div>
  );
}
