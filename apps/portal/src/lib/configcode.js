// Configuration as code (docs/config-as-code.md): what the settings page and
// the "View as code" dialog need besides React. YAML is written and read by
// the API (GET /api/config/export, POST /api/config/plan), so the portal
// carries no YAML library.

/** Kinds in the order the API applies them, with the module that owns each. */
export const CONFIG_KINDS = [
  ['AccessProfile', 'Access profiles', null],
  ['NotificationChannel', 'Notification channels', 'alerts'],
  ['SLO', 'SLOs', 'slo'],
  ['ProbeModule', 'Probe modules', 'synthetics'],
  ['Probe', 'Probes', 'synthetics'],
  ['Dashboard', 'Dashboards', null],
  ['Notebook', 'Notebooks', 'notebooks'],
  ['AlertRule', 'Alert rules', 'alerts'],
  ['Heartbeat', 'Heartbeats', 'alerts'],
];

export const FORMATS = [['yaml', 'YAML'], ['json', 'JSON']];

/** The export URL: every kind, one kind, or one resource (kind and id or name). */
export function exportPath({ format = 'yaml', kind = '', id = '', name = '', download = false } = {}) {
  const q = new URLSearchParams({ format });
  if (kind) q.set('kind', kind);
  if (id) q.set('id', id);
  if (name) q.set('name', name);
  if (download) q.set('download', '1');
  return `/api/config/export?${q}`;
}

/** File name for a download. */
export function fileName({ format = 'yaml', kind = '', name = '' } = {}) {
  const base = name || (kind ? `nochaos-${kind.toLowerCase()}` : 'nochaos-config');
  return `${base}.${format === 'json' ? 'json' : 'yaml'}`;
}

/** yaml or json, from the text (JSON starts with { or [), or from a file name. */
export function guessFormat(text, file = '') {
  if (/\.json$/i.test(file)) return 'json';
  if (/\.ya?ml$/i.test(file)) return 'yaml';
  const first = String(text ?? '').trimStart()[0];
  return first === '{' || first === '[' ? 'json' : 'yaml';
}

/** Badge class of a plan action. */
export function actionClass(action) {
  return { create: 'ok', update: 'info', delete: 'error' }[action] ?? '';
}

const ORDER = { delete: 0, create: 1, update: 2, unchanged: 3 };

/** Plan items with what changes first (deletes on top), unchanged last. */
export function sortPlan(items = []) {
  return [...items].sort((a, b) => (ORDER[a.action] ?? 9) - (ORDER[b.action] ?? 9) || (a.document ?? 0) - (b.document ?? 0));
}

/** Count of resources the plan changes. */
export function changeCount(summary = {}) {
  return (summary.create || 0) + (summary.update || 0) + (summary.delete || 0);
}

/** Short text of a value in a diff line. */
export function valueText(v) {
  if (v === undefined) return '';
  if (typeof v === 'string') return v.length > 80 ? `"${v.slice(0, 77)}..."` : JSON.stringify(v);
  const s = JSON.stringify(v);
  return s.length > 80 ? `${s.slice(0, 77)}...` : s;
}

/** One change as a line: "path: from -> to", "path added: to", "path removed". */
export function changeText(c) {
  if (c.from === undefined) return `${c.path} added: ${valueText(c.to)}`;
  if (c.to === undefined) return `${c.path} removed (was ${valueText(c.from)})`;
  return `${c.path}: ${valueText(c.from)} -> ${valueText(c.to)}`;
}

/** The confirmation an apply asks for, or null when nothing is deleted. */
export function confirmText(summary = {}) {
  const n = summary.delete || 0;
  if (!n) return null;
  return `Apply and delete ${n} resource${n === 1 ? '' : 's'} that the document does not have? This cannot be undone.`;
}

/** The errors of a failed plan or apply (ApiError body), one per document. */
export function planErrors(err) {
  const list = err?.body?.errors;
  if (Array.isArray(list) && list.length) return list;
  return err ? [{ message: err.message || String(err) }] : [];
}

/** Where an error is: "document 3, AlertRule high-errors, spec". */
export function errorWhere(e) {
  const parts = [];
  if (e.document) parts.push(`document ${e.document}`);
  if (e.kind) parts.push(e.name ? `${e.kind} ${e.name}` : e.kind);
  if (e.field) parts.push(e.field);
  return parts.join(', ');
}
