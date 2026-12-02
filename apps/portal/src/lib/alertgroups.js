// Alerts page: rules grouped by what they need from you, worst first. Pure.

export const GROUPS = [
  ['firing', 'Firing', 'the condition holds now: notifications go out (unless muted)'],
  ['pending', 'Pending', 'the condition holds, waiting for its "for" time before firing'],
  ['problem', 'No data or error', 'the rule cannot be evaluated: no data in the window, or the query failed'],
  ['new', 'Not evaluated yet', 'created less than a minute ago'],
  ['ok', 'OK', 'the condition does not hold'],
  ['off', 'Off', 'turned off: not evaluated, never notifies'],
];

/** The group of a rule. */
export function groupOf(v) {
  if (!v.enabled) return 'off';
  const s = v.status?.state;
  if (!s) return 'new';
  if (s === 'error' || s === 'nodata') return 'problem';
  return s === 'firing' || s === 'pending' || s === 'ok' ? s : 'problem';
}

/** Non-empty groups in order, rules sorted by name inside. */
export function groupRules(rules) {
  const by = {};
  for (const v of rules) (by[groupOf(v)] ||= []).push(v);
  return GROUPS.filter(([k]) => by[k]?.length).map(([key, label, hint]) => ({
    key, label, hint, rows: by[key].sort((a, b) => a.name.localeCompare(b.name)),
  }));
}

/** Counts per group, for the filter. */
export function groupCounts(rules) {
  const out = Object.fromEntries(GROUPS.map(([k]) => [k, 0]));
  for (const v of rules) out[groupOf(v)] += 1;
  return out;
}

/** The tab a rule belongs to: attention (firing, pending, no data, error), watching (on), off. */
export function tabOf(v) {
  const g = groupOf(v);
  if (g === 'off') return 'off';
  if (g === 'firing' || g === 'pending' || g === 'problem') return 'attention';
  return 'watching';
}

/** The page's one-line answer to "is anything wrong?". */
export function alertSummary(rules) {
  const c = groupCounts(rules);
  const firing = rules.filter((v) => groupOf(v) === 'firing');
  const watching = c.ok + c.new + c.pending + c.problem + c.firing;
  const parts = [];
  if (watching) parts.push(`${watching} ${watching === 1 ? 'rule' : 'rules'} on`);
  if (c.off) parts.push(`${c.off} off`);
  const rest = parts.join(', ');
  if (rules.length === 0) return { tone: 'idle', title: 'No alert rules yet', detail: 'Create one to be told when something breaks.' };
  if (firing.length) {
    const names = firing.slice(0, 3).map((v) => v.name).join(', ');
    return { tone: 'error', title: `${firing.length} ${firing.length === 1 ? 'alert' : 'alerts'} firing`, detail: `${names}${firing.length > 3 ? ` and ${firing.length - 3} more` : ''}. ${rest}.` };
  }
  if (c.pending || c.problem) {
    return { tone: 'warn', title: c.pending ? `${c.pending} about to fire` : `${c.problem} cannot be checked`, detail: `${c.problem ? `${c.problem} without data or with an error. ` : ''}${rest}.` };
  }
  if (watching === 0) return { tone: 'idle', title: 'Every rule is off', detail: `${c.off} ${c.off === 1 ? 'rule is' : 'rules are'} off: nothing is being watched. Turn them on below.` };
  return { tone: 'ok', title: 'Nothing is firing', detail: `${rest}.` };
}
