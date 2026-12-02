import { useEffect, useState } from 'react';
import { api } from '../api.js';

// What each part of the installation does, in the order it comes up. The
// API (GET /api/boot) says which ones answer; "api" is the API itself,
// which answers nothing until it has started.
export const STEPS = [
  { id: 'api', name: 'API', what: 'Accounts, permissions and every screen of the portal' },
  { id: 'database', name: 'Database', what: 'PostgreSQL: users, configuration and the first organization' },
  { id: 'cache', name: 'Cache', what: 'Redis: sessions, quotas and live rates' },
  { id: 'metrics', name: 'Metrics', what: 'VictoriaMetrics: stores metrics and the RED numbers of every service' },
  { id: 'logs', name: 'Logs', what: 'VictoriaLogs: stores and searches logs' },
  { id: 'traces', name: 'Traces', what: 'VictoriaTraces: stores traces and the service map' },
  { id: 'events', name: 'Events', what: 'ClickHouse: business events and analytics' },
  { id: 'grafana', name: 'Grafana', what: 'Dashboards and Explore inside the portal' },
  { id: 'jaeger', name: 'Jaeger', what: 'The trace timeline inside the portal' },
];

const POLL_MS = 2000;
// While the API is down the edge takes seconds to give up on it: past this,
// the API counts as starting and the screen shows at once.
export const FIRST_BOOT_ANSWER_MS = 2500;

/**
 * The installation's state while it starts: null before the first answer,
 * then { ready, components } with "api" first. A 404 means an edition
 * without the startup screen (public sign-up): ready at once.
 */
export async function bootState(timeoutMs = 0) {
  try {
    const call = api.boot();
    const b = await (timeoutMs > 0
      ? Promise.race([call, new Promise((_, no) => setTimeout(() => no(new Error('no answer yet')), timeoutMs))])
      : call);
    return { ready: !!b.ready, components: [{ component: 'api', status: 'ok' }, ...(b.components || [])] };
  } catch (err) {
    if (err?.status === 404) return { ready: true, components: [] };
    // Not answering yet (the edge says 502/503, or no network): the API
    // itself is still starting.
    return { ready: false, components: [{ component: 'api', status: 'starting' }] };
  }
}

function Mark({ status }) {
  if (status === 'ok') return <span className="starting-mark ok" aria-label="ready">✓</span>;
  if (status === 'disabled') return <span className="starting-mark off" aria-label="not installed">–</span>;
  return <span className="spinner" aria-label="starting" />;
}

/**
 * Full-screen startup page: what is being brought up and what each part
 * does. It polls until everything answers, then calls onReady.
 */
export default function Starting({ initial, onReady }) {
  const [state, setState] = useState(initial);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    let stop = false;
    let timer;
    const tick = async () => {
      const s = await bootState();
      if (stop) return;
      setState(s);
      if (s.ready) {
        onReady();
        return;
      }
      timer = setTimeout(tick, POLL_MS);
    };
    timer = setTimeout(tick, POLL_MS);
    const clock = setInterval(() => setSeconds((n) => n + 1), 1000);
    return () => { stop = true; clearTimeout(timer); clearInterval(clock); };
  }, [onReady]);

  const status = Object.fromEntries((state?.components || []).map((c) => [c.component, c.status]));
  // Before the API answers nothing else is known: everything after it waits.
  const apiUp = status.api === 'ok';
  const steps = STEPS.map((s) => ({ ...s, status: status[s.id] || (apiUp ? 'starting' : 'waiting') }))
    .filter((s) => s.status !== 'disabled');
  const done = steps.filter((s) => s.status === 'ok').length;
  // With the API, the database and the cache up the portal works; a store
  // that never answers (broken, not starting) must not lock people out.
  const core = ['api', 'database', 'cache'].every((id) => status[id] === 'ok');
  return (
    <div className="starting" role="status" aria-live="polite">
      <div className="starting-card">
        <h1>nochaos is starting</h1>
        <p className="muted">
          The first start takes a minute or two: the database is created, the stores start and the analytics jobs are submitted.
          This page continues on its own.
        </p>
        <div className="starting-progress" aria-hidden="true">
          <div style={{ width: `${Math.round((done / steps.length) * 100)}%` }} />
        </div>
        <ul className="starting-steps">
          {steps.map((s) => (
            <li key={s.id} className={`step-${s.status}`}>
              {s.status === 'waiting' ? <span className="starting-mark off" aria-label="waiting">○</span> : <Mark status={s.status} />}
              <div>
                <strong>{s.name}</strong>
                <span className="subtle small">{s.what}</span>
              </div>
            </li>
          ))}
        </ul>
        <p className="subtle small">{`${done} of ${steps.length} ready, ${seconds} s`}</p>
        {core && <button type="button" className="btn block" onClick={onReady}>Continue without waiting</button>}
      </div>
    </div>
  );
}
