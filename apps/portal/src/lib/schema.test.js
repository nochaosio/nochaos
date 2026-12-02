import { describe, expect, it } from 'vitest';
import { describeChange, filterSubjects, kindOf, kpis, semconvBadge, signalLabel, subjectNoun, tracesLink } from './schema.js';

describe('schema helpers', () => {
  it('describes each kind of change without data values', () => {
    expect(describeChange({ kind: 'type_changed', attribute: 'http.response.status_code', old_value: 'int', new_value: 'string' }))
      .toEqual({ attribute: 'http.response.status_code', before: 'int', after: 'string', note: '' });
    expect(describeChange({ kind: 'semconv_rename', attribute: 'http.status_code', old_value: 'http.response.status_code', new_value: 'http.status_code' }))
      .toMatchObject({ attribute: null, before: 'http.response.status_code', after: 'http.status_code' });
    expect(describeChange({ kind: 'attribute_added', attribute: 'user.id', new_value: 'string' })).toMatchObject({ before: null, after: 'string', note: 'new key' });
    expect(describeChange({ kind: 'attribute_removed', attribute: 'http.route', old_value: 'string' })).toMatchObject({ before: 'string', after: null });
    expect(describeChange({ kind: 'cardinality_jump', attribute: 'user_id', old_value: '20', new_value: '5123' })).toMatchObject({ before: '~20', after: '~5.1k' });
    expect(describeChange({ kind: 'cardinality_jump', attribute: 'x', old_value: 'junk', new_value: '' })).toMatchObject({ before: '~0', after: '~0' });
    expect(describeChange({ kind: 'deprecated_attribute', attribute: 'db.system', new_value: 'db.system.name' })).toMatchObject({ after: 'use db.system.name' });
    expect(describeChange({ kind: 'deprecated_attribute', attribute: 'exception.escaped', new_value: '' }).note).toMatch(/no replacement/);
    expect(describeChange({ kind: 'limit_reached', new_value: '300 subjects per service' }).note).toBe('300 subjects per service');
    expect(describeChange({ kind: 'future_kind', attribute: 'a', old_value: 'x', new_value: 'y' })).toMatchObject({ before: 'x', after: 'y' });
  });

  it('labels kinds, signals and subjects', () => {
    expect(kindOf('cardinality_jump')).toMatchObject({ label: 'Cardinality jump', badge: 'error' });
    expect(kindOf('nope')).toMatchObject({ label: 'nope', badge: '' });
    expect(signalLabel('metrics')).toBe('Metrics');
    expect(signalLabel('')).toBe('—');
    expect(subjectNoun('logs')).toBe('Log scope');
    expect(subjectNoun('x')).toBe('Subject');
  });

  it('computes KPIs from the summary', () => {
    expect(kpis(null)).toEqual({ open: 0, renames: 0, jumps: 0, deprecated: 0 });
    expect(kpis({ open: 4, by_kind: { semconv_rename: { total: 2, open: 1 }, deprecated_attribute: { total: 3, open: 3 } } }))
      .toEqual({ open: 4, renames: 2, jumps: 0, deprecated: 3 });
  });

  it('turns semconv hints into badges', () => {
    expect(semconvBadge({ status: 'deprecated', replacement: 'http.response.status_code' })).toMatchObject({ label: 'deprecated → use http.response.status_code', kind: 'warn' });
    expect(semconvBadge({ status: 'deprecated' }).label).toBe('deprecated');
    expect(semconvBadge({ status: 'stable' }).kind).toBe('ok');
    expect(semconvBadge({ status: '' }).label).toBe('custom');
    expect(semconvBadge(undefined).label).toBe('custom');
  });

  it('filters subjects by subject or attribute name', () => {
    const subjects = [
      { subject: 'GET /cart', attributes: [{ attribute: 'http.route' }] },
      { subject: 'queue.depth', attributes: [{ attribute: 'messaging.system' }] },
    ];
    expect(filterSubjects(subjects, '')).toHaveLength(2);
    expect(filterSubjects(subjects, 'CART')).toHaveLength(1);
    expect(filterSubjects(subjects, 'messaging')[0].subject).toBe('queue.depth');
    expect(filterSubjects(null, 'x')).toEqual([]);
  });

  it('links span operations to their traces', () => {
    expect(tracesLink({ signal: 'traces', service: 'cart', subject: 'GET /cart/{id}' })).toBe('/traces?service=cart&operation=GET+%2Fcart%2F%7Bid%7D');
    expect(tracesLink({ signal: 'metrics', service: 'cart', subject: 'x' })).toBeNull();
    expect(tracesLink({ signal: 'traces', service: '', subject: 'x' })).toBeNull();
  });
});
