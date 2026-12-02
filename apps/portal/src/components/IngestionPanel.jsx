import { Link } from 'react-router-dom';
import { bytes, count, rate } from '../format.js';
import { overall, poolSegments, projectMonth, pushRate, signalRows } from '../lib/ingestion.js';
import { useEffect, useState } from 'react';
import { ArrowRight, ChartLine, Play, ScrollText, Waypoints, Zap } from './icons.jsx';
import { Sparkline } from './TimeChart.jsx';
import { Card } from './ui.jsx';
import LiveIntake from './LiveIntake.jsx';
import StickRunner from './StickRunner.jsx';

const ICON = { metrics: ChartLine, traces: Waypoints, logs: ScrollText, events: Zap, sessions: Play };
const STATUS = {
  idle: ['', 'idle'], ok: ['ok', 'healthy'], warn: ['warn', 'near limit'], crit: ['error', 'at limit'], blocked: ['error', 'paused, 429'],
};
const pctText = (p) => (p == null ? '' : p < 0.001 && p > 0 ? '<0.1%' : `${(p * 100).toFixed(p < 0.1 ? 1 : 0)}%`);
const SEG_COLORS = { logs: 'var(--c1)', traces: 'var(--c2)', events: 'var(--c3)' };

/** A limit bar coloured by how close it is: ok, warn (70 %), crit (90 %). */
function LimitBar({ label, value, limit, part, empty }) {
  const lvl = part == null ? 'idle' : part >= 0.9 ? 'crit' : part >= 0.7 ? 'warn' : 'ok';
  const fill = Math.min(100, Math.max(part ? 1.5 : 0, (part || 0) * 100));
  return (
    <div className="ig-bar">
      <div className="ig-bar-head">
        <span className="subtle">{label}</span>
        <span className="num">{part == null ? <span className="subtle">{empty}</span> : <><b>{bytes(value)}</b> <span className="subtle">of {bytes(limit)}</span> <span className={`ig-pct ${lvl}`}>{pctText(part)}</span></>}</span>
      </div>
      <div className={`ig-track ${lvl}`}>
        {/* The fill shows the slice of a green-amber-red scale that spans the whole limit. */}
        <i style={{ width: `${fill}%`, backgroundSize: fill > 0 ? `${(100 / fill) * 100}% 100%` : undefined }} />
      </div>
    </div>
  );
}

/** The storage pool as a ring: the shares of logs, traces and events, and the part used when measured. */
function PoolRing({ pool }) {
  const r = 46;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div className="ig-ring-wrap">
      <svg className="ig-ring" viewBox="0 0 120 120" role="img" aria-label={`Storage pool ${bytes(pool.total)}`}>
        <circle cx="60" cy="60" r={r} className="ig-ring-bg" />
        {pool.shares.map((s) => {
          const len = s.part * c;
          const el = <circle key={s.signal} cx="60" cy="60" r={r} className="ig-ring-seg" stroke={SEG_COLORS[s.signal] || 'var(--c4)'}
            strokeDasharray={`${Math.max(0, len - 2)} ${c}`} strokeDashoffset={-offset} />;
          offset += len;
          return el;
        })}
        {pool.usedShare != null && <circle cx="60" cy="60" r={r - 11} className="ig-ring-used" strokeDasharray={`${pool.usedShare * 2 * Math.PI * (r - 11)} ${c}`} />}
      </svg>
      <div className="ig-ring-center">
        {pool.usedShare != null
          ? <><b className="num">{pctText(pool.usedShare)}</b><span className="subtle">used of {bytes(pool.total)}</span></>
          : <><b className="num">{bytes(pool.total)}</b><span className="subtle">storage pool</span></>}
      </div>
    </div>
  );
}

/**
 * Overview > Data ingestion: the installation's limits and how much of each
 * is in use, live. link ({ to, label }) opens more detail when a build adds it. Numbers come from the usage stream; nothing here queries the
 * stores.
 */
export default function IngestionPanel({ usage, live, link = null }) {
  const [history, setHistory] = useState([]);
  useEffect(() => { setHistory((h) => pushRate(h, usage)); }, [usage]);
  const rows = signalRows(usage);
  const pool = poolSegments(usage);
  const status = overall(rows);
  const total = (usage?.signals || []).reduce((a, s) => a + (s.bytes_per_sec || 0), 0);
  const projected = projectMonth(usage?.month_bytes);
  const now = new Date();
  const monthDays = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const monthPart = (now.getDate() - 1 + now.getHours() / 24) / monthDays;

  return (
    <Card title="Data ingestion" tip="A signal may have a daily ingestion ceiling and a share of the storage. Bars turn amber at 70 % and red at 90 %; a paused signal answers HTTP 429 until the next day or until space frees up."
      actions={<span className="row small" style={{ gap: 12 }}>
        {status !== 'idle' && <span className={`badge ${STATUS[status][0]}`}>{status === 'ok' ? 'all within limits' : STATUS[status][1]}</span>}
        <span className="row muted"><StickRunner running={live} label={live ? 'live' : 'connecting'} />{live ? 'Live' : 'Connecting'}</span>
        {link?.to && <Link to={link.to} className="row accent-link">{link.label}<ArrowRight size={14} /></Link>}
      </span>}>
      {!usage ? <div className="skeleton" style={{ height: 220 }} /> : (
        <div className="ig">
          <LiveIntake usage={usage} />
          <div className="ig-tiles">
            {pool && (
              <div className="ig-tile ig-pool">
                <PoolRing pool={pool} />
                <div className="ig-legend">
                  {pool.shares.map((s) => (
                    <div key={s.signal} className="ig-legend-row"><i style={{ background: SEG_COLORS[s.signal] || 'var(--c4)' }} /><span className="grow">{s.signal}</span><span className="num subtle">{bytes(s.bytes)}</span></div>
                  ))}
                  <div className="subtle small">{pool.used == null ? 'Shares of the pool (used space not measured yet)' : `${pool.mode} shares, full ones drop their oldest data`}</div>
                </div>
              </div>
            )}
            <div className="ig-tile">
              <span className="ig-label">This month</span>
              <b className="ig-big num">{bytes(usage.month_bytes || 0)}</b>
              <span className="subtle small num">{count(usage.month_items || 0)} items ingested</span>
              <div className="ig-month"><i style={{ width: `${Math.min(100, monthPart * 100)}%` }} /></div>
              <span className="small">{projected ? <>On pace for <b className="num">{bytes(projected)}</b> by month end</> : <span className="subtle">Pace shows after the first hour</span>}</span>
            </div>
            <div className="ig-tile">
              <span className="ig-label">Live rate</span>
              <b className="ig-big num">{bytes(total)}/s</b>
              <Sparkline points={history.length > 1 ? history : null} width={220} height={40} color="var(--brand)" />
              <span className="subtle small num">{rows.filter((r) => r.rate > 0).map((r) => `${rate(r.rate)} ${r.unit}`).join(', ') || 'nothing flowing right now'}</span>
            </div>
          </div>
          <div className="ig-signals">
            {rows.map((r) => {
              const Icon = ICON[r.signal] || Zap;
              return (
                <div key={r.signal} className={`ig-signal ${r.status}`}>
                  <div className="ig-signal-head">
                    <span className="ig-icon"><Icon size={16} /></span>
                    <b>{r.name}</b>
                    <span className={`badge ${STATUS[r.status][0]}`}>{STATUS[r.status][1]}</span>
                    <span className="grow" />
                    <span className="num small">{r.rate > 0 ? <>{rate(r.rate)} <span className="subtle">{r.unit}</span></> : <span className="subtle">no data now</span>}</span>
                  </div>
                  {r.dailyLimit > 0 && <LimitBar label="Today" value={r.todayBytes} limit={r.dailyLimit} part={r.today} empty="" />}
                  {r.signal === 'metrics'
                    ? <div className="ig-bar-head"><span className="subtle">Series</span><span className="num"><b>{count(usage.series_limit || 0)}</b> <span className="subtle">active series allowed, {count(usage.metric_points_per_minute || 0)} points a minute</span>{usage.series_dropped > 0 && <span className="ig-pct crit"> {count(usage.series_dropped)} dropped</span>}</span></div>
                    : <LimitBar label={r.inPool ? 'Stored (share)' : 'Stored'} value={r.storedBytes} limit={r.storageLimit} part={r.stored} empty={`not measured yet, limit ${bytes(r.storageLimit)}`} />}
                  <div className="ig-foot subtle small num"><span>{bytes(r.monthBytes)} this month</span><span>{r.retention ? `keeps ${r.retention} d` : ''}</span></div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Card>
  );
}

