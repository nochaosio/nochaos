import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { FlaskConical } from './icons.jsx';
import Popover from './Popover.jsx';
import { Segmented } from './ui.jsx';

// Fake data (GET/PUT/DELETE /api/fake-data, community edition): an admin
// sends realistic demo telemetry of every kind into one environment for a
// while, to try the platform without instrumenting anything.

// What each volume sends a second, measured against a stub ingest that
// counts spans, log records, metric points and events (fakeRates in the
// API's fakedata.go): an estimate, the generator is random around these.
// Hosts and Kubernetes add about 20 metric points a second at any volume.
export const RATES = [
  ['low', 'Low', { spans: 9, logs: 1, points: 20, events: 0.4 }],
  ['medium', 'Medium', { spans: 71, logs: 8, points: 21, events: 2.6 }],
  ['high', 'High', { spans: 893, logs: 106, points: 25, events: 13 }],
];

/** 1234 -> "1.2k", 3700000 -> "3.7M". */
export function compact(n) {
  if (n >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${+(n / 1e3).toFixed(1)}k`;
  return `${+n.toFixed(1)}`;
}

/**
 * What a run will send: a second, per signal, and in total for its
 * duration (a day for Always, minutes 0).
 */
export function estimate(rateId, minutes) {
  const r = RATES.find(([id]) => id === rateId)?.[2];
  if (!r) return '';
  const perSec = r.spans + r.logs + r.points + r.events;
  const seconds = (minutes || 1440) * 60;
  const span = minutes ? DURATIONS.find(([m]) => m === minutes)?.[1] : 'a day';
  const n = (v, one, many) => `${compact(v)} ${v === 1 ? one : many}`;
  return `About ${n(r.spans, 'span', 'spans')}, ${n(r.logs, 'log', 'logs')}, ${n(r.points, 'metric point', 'metric points')} and ${n(r.events, 'event', 'events')} a second: about ${compact(perSec * seconds)} items in ${span}.`;
}
// Minutes; 0 runs until someone turns it off.
export const DURATIONS = [[15, '15 min'], [60, '1 hour'], [240, '4 hours'], [0, 'Always']];

const REFRESH_MS = 30000;
// Where demo data goes unless the admin picks another environment: created
// with the community organization (signals.SyntheticEnvironment).
export const DEFAULT_ENVIRONMENT = 'synthetic';

/** The environment preselected: synthetic when it has room for a key, else the first that has. */
export function defaultEnvironment(list) {
  const free = (list || []).filter((e) => e.active_keys < MAX_KEYS);
  return (free.find((e) => e.name === DEFAULT_ENVIRONMENT) || free[0] || list?.[0])?.name || '';
}
const MAX_KEYS = 3; // API keys per environment (the run needs one of its own)

/** "in 42 min" or "in 3 h 5 min" until an RFC 3339 time. */
export function remaining(until, now = Date.now()) {
  const min = Math.max(0, Math.round((Date.parse(until) - now) / 60000));
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
}

const canRun = (me) => ['owner', 'admin'].includes(me?.role);

/**
 * Top bar control. Hidden where fake data is not offered (cloud edition,
 * or an installation without FAKE_DATA_ENDPOINT).
 */
export default function FakeData({ me }) {
  const [state, setState] = useState(null);
  const load = useCallback(() => api.fakeData().then(setState).catch(() => setState({ available: false })), []);
  useEffect(() => {
    load();
    const t = setInterval(load, REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);
  if (!state?.available) return null;
  const on = !!state.on;
  return (
    <Popover keepOpen label="Fake data" width={340} trigger={(p) => (
      <button {...p} className={`wb-item wb-hide-sm ${on ? 'fake-on' : ''}`} title={on ? `Fake data on: ${state.environment}, ${state.rate}` : 'Fake data'}
        aria-label={on ? `Fake data on in ${state.environment}` : 'Fake data: off'}>
        <FlaskConical />{on && <span className="fake-dot" aria-hidden="true" />}
      </button>
    )}>
      <div className="menu-head">
        <b>fake data</b>
        <span className={`badge ${on ? 'ok' : ''}`}>{on ? 'on' : 'off'}</span>
      </div>
      {on ? <Running state={state} me={me} onChange={load} /> : <Start me={me} onChange={setState} />}
    </Popover>
  );
}

function Running({ state, me, onChange }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const rate = RATES.find(([id]) => id === state.rate);
  const stop = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.fakeDataStop();
      await onChange();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fake-body">
      <p className="small">
        {`Sending to ${state.environment}, ${rate ? `${rate[1].toLowerCase()} volume` : state.rate}.`}
      </p>
      <p className="subtle small">{`${state.always ? 'Runs until turned off' : `Stops on its own in ${remaining(state.until)}`}${state.started_by ? `. Turned on by ${state.started_by}` : ''}.`}</p>
      {error && <div className="form-error">{error.message}</div>}
      {canRun(me)
        ? <button type="button" className="btn block" disabled={busy} onClick={stop}>{busy ? <span className="spinner" /> : 'Turn off now'}</button>
        : <p className="subtle small">Only admins turn it off.</p>}
    </div>
  );
}

function Start({ me, onChange }) {
  const [envs, setEnvs] = useState(null);
  const [form, setForm] = useState({ environment: '', rate: 'low', minutes: 60 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const admin = canRun(me);
  useEffect(() => {
    if (!admin) return;
    api.environments().then((list) => {
      setEnvs(list);
      setForm((f) => ({ ...f, environment: f.environment || defaultEnvironment(list) }));
    }).catch(setError);
  }, [admin]);
  if (!admin) {
    return <div className="fake-body"><p className="subtle small">Demo data of every kind, to try the platform. Only admins turn it on.</p></div>;
  }
  const start = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onChange(await api.fakeDataStart(form));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="fake-body" onSubmit={start}>
      <p className="subtle small">Demo data of every kind, to try the platform.</p>
      <label className="field">
        <span>Environment</span>
        <select className="input" value={form.environment} onChange={(e) => setForm({ ...form, environment: e.target.value })} required disabled={!envs}>
          {(envs || []).map((env) => (
            <option key={env.name} value={env.name} disabled={env.active_keys >= MAX_KEYS}>
              {env.active_keys >= MAX_KEYS ? `${env.name} (3 API keys: no room)` : env.name}
            </option>
          ))}
        </select>
      </label>
      <div className="field">
        <span>Volume</span>
        <Segmented options={RATES.map(([id, label]) => [id, label])} value={form.rate} onChange={(rate) => setForm({ ...form, rate })} />
      </div>
      <div className="field">
        <span>For</span>
        <Segmented options={DURATIONS} value={form.minutes} onChange={(minutes) => setForm({ ...form, minutes })} />
      </div>
      <p className="subtle small" aria-live="polite">{estimate(form.rate, form.minutes)}</p>
      {error && <div className="form-error">{error.message}</div>}
      <button className="btn primary block" disabled={busy || !form.environment} type="submit">{busy ? <span className="spinner" /> : 'Turn on'}</button>
    </form>
  );
}
