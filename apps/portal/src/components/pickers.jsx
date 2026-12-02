import { retentionDays } from '../lib/edition.js';
import { Check, ChevronDown, Clock, Layers } from './icons.jsx';
import { RANGES, useFilters, useMe } from '../lib/context.jsx';
import { api } from '../api.js';
import { useAsync } from '../lib/hooks.js';
import Popover from './Popover.jsx';

function Dropdown({ icon: Icon, label, ariaLabel, children, width }) {
  return (
    <Popover width={width} label={ariaLabel} trigger={(p) => (
      <button {...p} className="btn picker" aria-label={`${ariaLabel}: ${label}`}>
        <Icon />
        <span className="ellipsis">{label}</span>
        <ChevronDown className="chev" />
      </button>
    )}>
      {children}
    </Popover>
  );
}

/** Global time range, limited to the metrics retention of the account. */
export function TimePicker() {
  const { me } = useMe();
  const { range, setRange } = useFilters();
  // 0: the platform sets no retention, every range is offered.
  const maxDays = retentionDays(me, 'metrics') || Infinity;
  const current = RANGES.find((r) => r.id === range) || RANGES[1];
  return (
    <Dropdown icon={Clock} label={current.label} ariaLabel="Time range" width={220}>
      <div className="menu-label">Relative time</div>
      {RANGES.map((r) => (
        <button key={r.id} type="button" role="menuitemradio" aria-checked={r.id === range} className={r.id === range ? 'on' : ''} disabled={r.days > maxDays} style={r.days > maxDays ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}
          onClick={() => r.days <= maxDays && setRange(r.id)}>
          <span>{r.label}</span>
          {r.days > maxDays ? <span className="subtle small">not kept</span> : r.id === range ? <Check size={14} /> : <span className="subtle small">{r.short}</span>}
        </button>
      ))}
    </Dropdown>
  );
}

/** Environment filter (deployment.environment.name). */
export function EnvPicker({ envs: seen = [] }) {
  const { env, setEnv } = useFilters();
  // The Kiali look keeps the environments in the top bar (EnvMultiPicker).
  if (typeof document !== 'undefined' && document.documentElement.dataset.skin === 'kiali') return null;
  const account = useAsync(() => api.environments(), []);
  const envs = [...new Set([...(account.data || []).map((e) => e.name), ...seen])].sort();
  return (
    <Dropdown icon={Layers} label={env || 'All environments'} ariaLabel="Environment" width={200}>
      <button type="button" className={!env ? 'on' : ''} onClick={() => setEnv('')}><span>All environments</span>{!env && <Check size={14} />}</button>
      {envs.length > 0 && <div className="sep" />}
      {envs.map((e) => (
        <button key={e} type="button" className={e === env ? 'on' : ''} onClick={() => setEnv(e)}><span className="mono">{e}</span>{e === env && <Check size={14} />}</button>
      ))}
    </Dropdown>
  );
}

/**
 * Environments as a checklist in the top bar: tick one or several (the
 * filter becomes ?env=a,b and every page reads them together), or All.
 */
export function EnvMultiPicker() {
  const { env, setEnv } = useFilters();
  const account = useAsync(() => api.environments(), []);
  const all = (account.data || []).map((e) => e.name).sort();
  const picked = String(env || '').split(',').filter(Boolean);
  const set = (list) => setEnv([...new Set(list)].sort().join(','));
  const toggle = (e) => set(picked.includes(e) ? picked.filter((x) => x !== e) : [...picked, e]);
  const label = picked.length === 0 ? 'All environments' : picked.length === 1 ? picked[0] : `${picked.length} environments`;
  return (
    <Popover label="Environments" width={260} trigger={(p) => (
      <button {...p} className={`wb-item wb-env ${picked.length ? 'on' : ''}`} aria-label={`Environments: ${label}`} title={picked.join(', ') || 'All environments'}>
        <Layers /><span className="wb-env-label">{label}</span><ChevronDown className="chev" />
      </button>
    )}>
      <div className="menu-head"><b>environments</b>{picked.length > 0 && <button type="button" className="btn sm ghost" onClick={() => setEnv('')}>Clear</button>}</div>
      <div className="env-check">
        <label className={picked.length === 0 ? 'on' : ''}>
          <input type="checkbox" checked={picked.length === 0} onChange={() => setEnv('')} />
          <span>All environments</span>
        </label>
        <div className="sep" />
        {all.length === 0 && <div className="menu-empty">{account.loading ? 'Loading…' : 'No environments yet'}</div>}
        {all.map((e) => (
          <label key={e} className={picked.includes(e) ? 'on' : ''}>
            <input type="checkbox" checked={picked.includes(e)} onChange={() => toggle(e)} />
            <span className="mono">{e}</span>
          </label>
        ))}
      </div>
    </Popover>
  );
}
