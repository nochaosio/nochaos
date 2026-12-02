import { useMemo } from 'react';
import { api } from '../api.js';
import { usePoll } from '../lib/hooks.js';
import { SLOT_CLASS, statusBars } from '../lib/statusbars.js';

const LABEL = { firing: 'missed (alert firing)', error: 'evaluation error', nodata: 'no data yet', pending: 'late, within grace', ok: 'on time' };
const hhmm = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * Status-page bars of one rule over the last hours: green while pings came
 * on time, red while the alert fired, amber while late within the grace,
 * grey without data. From the rule's recorded state changes.
 */
export default function StatusBars({ rule, hours = 24, n = 48 }) {
  const hist = usePoll(() => api.alertHistory(rule.id, 500), 30000, [rule.id]);
  const now = Date.now();
  const { slots, uptime } = useMemo(
    () => statusBars(hist.data || [], rule.status?.state || null, { from: now - hours * 3600e3, to: now, n, createdAt: rule.created_at }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hist.data, rule.status?.state, rule.created_at, Math.floor(now / 60000)],
  );
  return (
    <div className="sbars">
      <div className="sbars-row" role="img" aria-label={`Last ${hours} hours: ${uptime == null ? 'no data' : `${(uptime * 100).toFixed(2)}% on time`}`}>
        {slots.map((s) => (
          <i key={s.from} className={`sbar ${s.state ? SLOT_CLASS[s.state] : 'none'}`} title={`${hhmm(s.from)} to ${hhmm(s.to)}: ${s.state ? LABEL[s.state] : 'before the heartbeat existed'}`} />
        ))}
      </div>
      <div className="row-between subtle small">
        <span>{hours} h ago</span>
        <span>{uptime == null ? 'no data yet' : <><b className="num">{(uptime * 100).toFixed(uptime === 1 ? 0 : 2)}%</b> on time</>}</span>
        <span>now</span>
      </div>
    </div>
  );
}
