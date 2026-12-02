// Pure helpers of the Schema changes page (data from the Flink schema-drift
// job through /api/schema/*).

import { count } from '../format.js';

/** Change kinds the job reports: label, badge class and one-line meaning. */
export const KINDS = {
  attribute_added: { label: 'Attribute added', badge: 'info', help: 'A key not in the learned schema started arriving.' },
  attribute_removed: { label: 'Attribute removed', badge: 'warn', help: 'A key carried in most minutes stopped arriving for 15 active minutes.' },
  type_changed: { label: 'Type changed', badge: 'error', help: 'Most values of the key now have another OTLP type.' },
  semconv_rename: { label: 'Semconv rename', badge: 'warn', help: 'A key appeared under the deprecated (or stable) semantic convention name of a key in the schema.' },
  cardinality_jump: { label: 'Cardinality jump', badge: 'error', help: 'Distinct values in 10 minutes grew over 10x the baseline and above 1,000.' },
  deprecated_attribute: { label: 'Deprecated name', badge: 'warn', help: 'A deprecated semantic convention name is in use.' },
  limit_reached: { label: 'Limit reached', badge: 'error', help: 'More subjects or attribute keys than the job tracks; the rest is not analysed.' },
};

export const KIND_OPTIONS = Object.entries(KINDS).map(([id, k]) => [id, k.label]);

export const SIGNALS = [['traces', 'Traces'], ['metrics', 'Metrics'], ['logs', 'Logs']];

export const STATUSES = [['open', 'Open'], ['acked', 'Acknowledged'], ['all', 'All']];

export function kindOf(kind) {
  return KINDS[kind] || { label: kind || 'Unknown', badge: '', help: '' };
}

export function signalLabel(signal) {
  return (SIGNALS.find(([id]) => id === signal) || [signal, signal || '—'])[1];
}

/** What a subject is, per signal (span operation, metric, log scope). */
export function subjectNoun(signal) {
  return { traces: 'Span operation', metrics: 'Metric', logs: 'Log scope' }[signal] || 'Subject';
}

/**
 * How a change reads in the table: the attribute shown, and the transition
 * (before -> after). Values are types, names or counts, never data.
 */
export function describeChange(c) {
  const attr = c.attribute || '';
  switch (c.kind) {
    case 'attribute_added':
      return { attribute: attr, before: null, after: c.new_value || null, note: 'new key' };
    case 'attribute_removed':
      return { attribute: attr, before: c.old_value || null, after: null, note: 'no longer sent' };
    case 'type_changed':
      return { attribute: attr, before: c.old_value, after: c.new_value, note: '' };
    case 'semconv_rename':
      return { attribute: null, before: c.old_value, after: c.new_value, note: '' };
    case 'cardinality_jump':
      return { attribute: attr, before: `~${count(Number(c.old_value) || 0)}`, after: `~${count(Number(c.new_value) || 0)}`, note: 'distinct values / 10 min' };
    case 'deprecated_attribute':
      return { attribute: attr, before: null, after: c.new_value ? `use ${c.new_value}` : null, note: c.new_value ? '' : 'deprecated, no replacement' };
    case 'limit_reached':
      return { attribute: null, before: null, after: null, note: c.new_value };
    default:
      return { attribute: attr, before: c.old_value || null, after: c.new_value || null, note: '' };
  }
}

/** KPI numbers from the API summary (all in the selected range). */
export function kpis(summary) {
  const by = summary?.by_kind || {};
  const total = (k) => by[k]?.total || 0;
  return {
    open: summary?.open || 0,
    renames: total('semconv_rename'),
    jumps: total('cardinality_jump'),
    deprecated: total('deprecated_attribute'),
  };
}

/** Semantic convention badge of an attribute: { label, kind, title }. */
export function semconvBadge(hint) {
  if (hint?.status === 'deprecated') {
    return hint.replacement
      ? { label: `deprecated → use ${hint.replacement}`, kind: 'warn', title: `Rename to the stable name ${hint.replacement}` }
      : { label: 'deprecated', kind: 'warn', title: 'Deprecated without a replacement' };
  }
  if (hint?.status === 'stable') return { label: 'stable', kind: 'ok', title: 'Stable OpenTelemetry semantic convention name' };
  return { label: 'custom', kind: '', title: 'Not a semantic convention name known to the platform' };
}

/** Subjects whose name or attribute names contain the text (case-insensitive). */
export function filterSubjects(subjects, text) {
  const q = (text || '').trim().toLowerCase();
  if (!q) return subjects || [];
  return (subjects || []).filter((s) => s.subject.toLowerCase().includes(q) || s.attributes.some((a) => a.attribute.toLowerCase().includes(q)));
}

/** Link to the traces of a span operation, or null for other signals. */
export function tracesLink(c) {
  if (c.signal !== 'traces' || !c.service) return null;
  const q = new URLSearchParams({ service: c.service });
  if (c.subject) q.set('operation', c.subject);
  return `/traces?${q}`;
}
