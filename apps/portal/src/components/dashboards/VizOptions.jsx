import { ChartArea, ChartBar, ChartBarH, ChartLine, ChartPie, Funnel, Gauge, GridNine, Hash, ListBullets, Plus, Table, TextAa, X } from '../icons.jsx';
import { COLOR_TOKENS, colorVar, REDUCERS } from '../../lib/panels.js';
import { UNIT_GROUPS } from '../../lib/units.js';
import Combo from './Combo.jsx';

/** Every visualization: id, label, icon, and what it is for (tooltip). */
export const VIZ_CATALOG = [
  ['line', 'Time series', ChartLine, 'Lines over time'],
  ['area', 'Area', ChartArea, 'Filled areas over time, stacked or not'],
  ['stacked', 'Bars over time', ChartBar, 'Stacked bars per time bucket'],
  ['number', 'Stat', Hash, 'One big number with sparkline and change'],
  ['gauge', 'Gauge', Gauge, 'One value between min and max'],
  ['bar', 'Top list', ChartBarH, 'Horizontal bars per group, biggest first'],
  ['pie', 'Pie', ChartPie, 'Share of each group, pie or donut'],
  ['table', 'Table', Table, 'Sortable rows, cells colored by thresholds'],
  ['heatmap', 'Heatmap', GridNine, 'Buckets or groups over time by intensity'],
  ['list', 'Logs', ListBullets, 'Rows of logs, spans or events'],
  ['funnel', 'Funnel', Funnel, 'Steps of a funnel() query'],
  ['text', 'Text', TextAa, 'Markdown notes and links'],
];

/** Visualizations a panel can use with its source and query. */
export function vizChoices({ source, rows, analyticsOn }) {
  return VIZ_CATALOG.filter(([v]) => {
    if (rows) return v === 'list' || v === 'table' || v === 'text';
    if (v === 'list') return false;
    if (v === 'funnel') return analyticsOn && source === 'events';
    return true;
  });
}

export function VizPicker({ value, onChange, choices }) {
  return (
    <div className="vp" role="radiogroup" aria-label="Visualization">
      {choices.map(([v, label, Icon, about]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} className={`vp-item${value === v ? ' on' : ''}`} title={about} onClick={() => onChange(v)}>
          <Icon />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}

function Toggle({ label, checked, onChange, hint }) {
  return (
    <label className="op-toggle" title={hint}>
      <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

function Seg({ value, options, onChange, label }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map(([v, l]) => <button key={v} type="button" className={value === v ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  );
}

function Row({ label, children }) {
  return <div className="op-row"><span className="op-label">{label}</span><div className="op-ctl">{children}</div></div>;
}

export function Section({ title, children }) {
  return <section className="op-sec"><h3>{title}</h3>{children}</section>;
}

const LEGEND_VALUES = [['last', 'Last'], ['avg', 'Mean'], ['max', 'Max'], ['min', 'Min'], ['sum', 'Total']];

/** Options that depend on the visualization (Visualization tab). */
export function VizSettings({ p, set }) {
  const o = p.options || {};
  const setO = (patch) => {
    const next = { ...o, ...patch };
    for (const k of Object.keys(next)) if (next[k] === '' || next[k] === false || next[k] === undefined) delete next[k];
    set({ options: Object.keys(next).length ? next : undefined });
  };
  const lg = o.legend || {};
  const setL = (patch) => {
    const next = { ...lg, ...patch };
    if (!next.values?.length) delete next.values;
    if (!next.mode || next.mode === 'list') delete next.mode;
    if (!next.placement || next.placement === 'bottom') delete next.placement;
    setO({ legend: Object.keys(next).length ? next : undefined });
  };
  const chart = ['line', 'area', 'stacked'].includes(p.viz);
  const reducible = p.source === 'metrics' || ['number', 'gauge'].includes(p.viz);
  return (
    <>
      {chart && (
        <Section title="Graph">
          {p.viz === 'line' && <Row label="Stack series"><Toggle label="Stacked" checked={o.stacked} onChange={(v) => setO({ stacked: v })} /></Row>}
          {p.viz !== 'stacked' && <Row label="Points"><Toggle label="Show points" checked={o.points} onChange={(v) => setO({ points: v })} /></Row>}
        </Section>
      )}
      {chart && (
        <Section title="Legend">
          <Row label="Mode"><Seg label="Legend mode" value={lg.mode || 'list'} onChange={(v) => setL({ mode: v })} options={[['list', 'List'], ['table', 'Table'], ['hidden', 'Hidden']]} /></Row>
          {lg.mode !== 'hidden' && <Row label="Placement"><Seg label="Legend placement" value={lg.placement || 'bottom'} onChange={(v) => setL({ placement: v })} options={[['bottom', 'Bottom'], ['right', 'Right']]} /></Row>}
          {lg.mode !== 'hidden' && (
            <Row label="Values">
              <div className="op-checks">
                {LEGEND_VALUES.map(([v, l]) => (
                  <Toggle key={v} label={l} checked={(lg.values || []).includes(v)}
                    onChange={(on) => setL({ values: on ? [...(lg.values || []), v] : (lg.values || []).filter((x) => x !== v) })} />
                ))}
              </div>
            </Row>
          )}
        </Section>
      )}
      {p.viz === 'number' && (
        <Section title="Stat">
          <Row label="Value"><select className="input" value={o.reducer || 'last'} onChange={(e) => setO({ reducer: e.target.value === 'last' ? '' : e.target.value })}>{REDUCERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Row>
          <Row label="Sparkline"><Toggle label="Trend in the background" checked={o.sparkline} onChange={(v) => setO({ sparkline: v })} /></Row>
          <Row label="Change"><Toggle label="Compare with the previous period" checked={o.delta} onChange={(v) => setO({ delta: v })} /></Row>
          {o.delta && <Row label="Better when"><Seg label="Better when" value={o.better || 'up'} onChange={(v) => setO({ better: v === 'up' ? '' : v })} options={[['up', 'Going up'], ['down', 'Going down']]} /></Row>}
          <Row label="Color"><Seg label="Color mode" value={o.color_mode || 'value'} onChange={(v) => setO({ color_mode: v === 'value' ? '' : v })} options={[['value', 'Value'], ['background', 'Background'], ['none', 'None']]} /></Row>
        </Section>
      )}
      {p.viz === 'gauge' && (
        <Section title="Gauge">
          <Row label="Value"><select className="input" value={o.reducer || 'last'} onChange={(e) => setO({ reducer: e.target.value === 'last' ? '' : e.target.value })}>{REDUCERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Row>
        </Section>
      )}
      {['bar', 'pie', 'table'].includes(p.viz) && (
        <Section title={p.viz === 'pie' ? 'Pie' : p.viz === 'bar' ? 'Top list' : 'Table'}>
          {reducible && <Row label="Value per series"><select className="input" value={o.reducer || 'last'} onChange={(e) => setO({ reducer: e.target.value === 'last' ? '' : e.target.value })}>{REDUCERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Row>}
          {p.viz === 'pie' && <Row label="Style"><Seg label="Pie style" value={o.donut ? 'donut' : 'pie'} onChange={(v) => setO({ donut: v === 'donut' })} options={[['pie', 'Pie'], ['donut', 'Donut']]} /></Row>}
          {p.viz === 'table' && <Row label="Cell color"><Seg label="Cell color" value={o.color_mode || 'value'} onChange={(v) => setO({ color_mode: v === 'value' ? '' : v })} options={[['value', 'Text'], ['background', 'Background'], ['none', 'None']]} /></Row>}
        </Section>
      )}
    </>
  );
}

function Swatches({ value, onChange, allowNone = false }) {
  return (
    <div className="sw-row" role="radiogroup" aria-label="Color">
      {allowNone && <button type="button" className={`sw none${!value ? ' on' : ''}`} title="Automatic" onClick={() => onChange('')}><X /></button>}
      {COLOR_TOKENS.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={value === c} className={`sw${value === c ? ' on' : ''}`} title={c} style={{ background: `var(${colorVar(c)})` }} onClick={() => onChange(c)} />
      ))}
    </div>
  );
}

const num = (v) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

/** Unit, decimals, scale, thresholds and overrides (Options tab). */
export function FieldOptions({ p, set, seriesNames = [] }) {
  const ths = p.thresholds || [];
  const setTh = (list) => set({ thresholds: list.length ? list : undefined });
  const ovs = p.overrides || [];
  const setOv = (list) => set({ overrides: list.length ? list : undefined });
  return (
    <>
      <Section title="Standard options">
        <Row label="Unit">
          <select className="input" value={p.unit || ''} onChange={(e) => set({ unit: e.target.value })}>
            {UNIT_GROUPS.map(([g, list]) => <optgroup key={g} label={g}>{list.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</optgroup>)}
          </select>
        </Row>
        {(p.unit === 'suffix' || p.unit === 'currency') && (
          <Row label={p.unit === 'currency' ? 'Symbol' : 'Suffix'}>
            <input className="input" maxLength={12} placeholder={p.unit === 'currency' ? '$' : 'pods'} value={p.unit_suffix || ''} onChange={(e) => set({ unit_suffix: e.target.value || undefined })} />
          </Row>
        )}
        <Row label="Decimals">
          <select className="input" value={p.decimals ?? ''} onChange={(e) => set({ decimals: e.target.value === '' ? undefined : Number(e.target.value) })}>
            <option value="">Auto</option>
            {[0, 1, 2, 3, 4, 5, 6].map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </Row>
        <Row label="Min / Max">
          <div className="op-pair">
            <input className="input" type="number" placeholder="auto" aria-label="Min" value={p.min ?? ''} onChange={(e) => set({ min: num(e.target.value) ?? undefined })} />
            <input className="input" type="number" placeholder="auto" aria-label="Max" value={p.max ?? ''} onChange={(e) => set({ max: num(e.target.value) ?? undefined })} />
          </div>
        </Row>
        <Row label="No value">
          <input className="input" maxLength={40} placeholder="—" value={p.no_value || ''} onChange={(e) => set({ no_value: e.target.value || undefined })} />
        </Row>
      </Section>
      <Section title="Thresholds">
        {ths.map((t, i) => (
          <div key={i} className="th-row">
            <span className="subtle small">From</span>
            <input className="input" type="number" value={t.value ?? ''} aria-label="Threshold value" onChange={(e) => setTh(ths.map((x, j) => (j === i ? { ...x, value: num(e.target.value) ?? 0 } : x)))} />
            <Swatches value={t.color} onChange={(c) => setTh(ths.map((x, j) => (j === i ? { ...x, color: c } : x)))} />
            <button type="button" className="btn icon sm" aria-label="Remove threshold" onClick={() => setTh(ths.filter((_, j) => j !== i))}><X /></button>
          </div>
        ))}
        {ths.length < 5 && (
          <button type="button" className="btn sm" onClick={() => setTh([...ths, { value: ths.length ? (ths[ths.length - 1].value || 0) * 2 || 10 : 80, color: ths.length ? 'crit' : 'warn' }])}><Plus />Add threshold</button>
        )}
      </Section>
      <Section title="Series overrides">
        {ovs.map((o, i) => (
          <div key={i} className="ov-row">
            <Combo value={o.match} options={seriesNames} placeholder="series name" onChange={(v) => setOv(ovs.map((x, j) => (j === i ? { ...x, match: v } : x)))} />
            <input className="input" placeholder="alias" maxLength={120} value={o.alias || ''} onChange={(e) => setOv(ovs.map((x, j) => (j === i ? { ...x, alias: e.target.value } : x)))} />
            <button type="button" className="btn icon sm" aria-label="Remove override" onClick={() => setOv(ovs.filter((_, j) => j !== i))}><X /></button>
            <Swatches allowNone value={o.color || ''} onChange={(c) => setOv(ovs.map((x, j) => (j === i ? { ...x, color: c } : x)))} />
          </div>
        ))}
        {ovs.length < 20 && <button type="button" className="btn sm" onClick={() => setOv([...ovs, { match: seriesNames.find((n) => !ovs.some((x) => x.match === n)) || '', alias: '', color: '' }])}><Plus />Add override</button>}
      </Section>
    </>
  );
}
