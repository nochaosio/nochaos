import { describe as group, expect, it } from 'vitest';
import { blankRule, defaultNotifyOn, describe, describeNotify, formatValue, inputToThreshold, sloAlertRule, sloNames, slugify, switchKind, thresholdToInput, toggleNotify, unitOf, validate } from './alerts.js';

const apm = (metric, threshold) => ({ ...blankRule(), name: 'x', threshold, config: { service: 'payment', metric } });

group('alert helpers', () => {
  it('resets the condition to the new kind defaults when switching kind', () => {
    // APM -> Frontend -> Heartbeat -> APM must not keep lcp_p75 or the 1 hour window.
    let r = { ...apm('latency_p99', 2000), environment: 'production', severity: 'critical' };
    for (const k of ['rum', 'heartbeat', 'apm']) r = switchKind(r, k);
    expect(r).toMatchObject({ kind: 'apm', op: '>', threshold: 0.05, window_s: 300, for_s: 120, name: 'x', environment: 'production', severity: 'critical' });
    expect(r.config).toMatchObject({ service: 'payment', metric: 'error_rate' });
    expect(thresholdToInput(r, r.threshold)).toBe('5');
    expect(switchKind(apm('error_rate', 0.05), 'rum')).toMatchObject({ threshold: 4000, window_s: 900, config: { metric: 'lcp_p75' } });
    expect(switchKind(apm('apdex', 0.85), 'heartbeat')).toMatchObject({ threshold: 3600, window_s: 3600, for_s: 0 });
    expect(switchKind({ ...switchKind(blankRule(), 'heartbeat'), for_s: 300 }, 'logs')).toMatchObject({ op: '>', threshold: 100, window_s: 300, for_s: 120 });
  });
  it('shows error rates in percent and stores ratios', () => {
    const r = apm('error_rate', 0.1);
    expect(thresholdToInput(r, 0.1)).toBe('10');
    expect(inputToThreshold(r, '12,5')).toBeCloseTo(0.125);
    expect(inputToThreshold(r, '')).toBeNaN();
    expect(inputToThreshold(r, 'abc')).toBeNaN();
    const lat = apm('latency_p95', 1500);
    expect(inputToThreshold(lat, '1500')).toBe(1500);
    expect(unitOf(lat)).toBe('ms');
  });
  it('formats values per metric', () => {
    expect(formatValue(apm('error_rate'), 0.123)).toBe('12%');
    expect(formatValue(apm('latency_p95'), 1500)).toBe('1.50 s');
    expect(formatValue(apm('apdex'), 0.8123)).toBe('0.81');
    expect(formatValue({ kind: 'events' }, 1234)).toBe('1.2k');
    expect(formatValue({ kind: 'metrics' }, 0.12345)).toBe('0.123');
    expect(formatValue({ kind: 'metrics' }, null)).toBe('—');
  });
  it('describes the condition', () => {
    const r = { ...apm('error_rate', 0.1), environment: 'production', window_s: 120, for_s: 60 };
    expect(describe(r)).toBe('error rate of payment in production > 10% over 2 min for 1 min');
    expect(describe({ kind: 'events', op: '>', threshold: 500, window_s: 300, for_s: 0, config: { event_type: 'payment.failed' } }))
      .toBe('payment.failed events > 500 over 5 min');
  });
  it('validates like the API', () => {
    expect(validate(apm('error_rate', 0.1))).toBeNull();
    expect(validate({ ...apm('error_rate', 0.1), name: ' ' })).toMatch(/name/);
    expect(validate({ ...apm('error_rate', NaN) })).toMatch(/number/);
    expect(validate({ ...blankRule(), name: 'l', kind: 'logs', config: { query: 'a | delete' } })).toMatch(/pipes/);
    expect(validate({ ...blankRule(), name: 's', config: { metric: 'error_rate', service: '' } })).toMatch(/service/);
  });
  it('handles heartbeats: silence units, description and slug validation', () => {
    const hb = { ...blankRule(), name: 'backup', kind: 'heartbeat', op: '>', threshold: 3600, window_s: 3600, for_s: 0, config: { heartbeat: 'nightly-backup' } };
    expect(validate(hb)).toBeNull();
    expect(validate({ ...hb, config: { heartbeat: 'Bad Slug' } })).toMatch(/slug/);
    expect(validate({ ...hb, config: { heartbeat: '' } })).toMatch(/slug/);
    expect(describe(hb)).toBe('nightly-backup is silent for more than 1 hour');
    expect(describe({ ...hb, environment: 'production', for_s: 300 })).toBe('nightly-backup in production is silent for more than 1 hour (plus 5 min of grace)');
    expect(formatValue(hb, 90)).toBe('90 s');
    expect(formatValue(hb, 600)).toBe('10 min');
    expect(formatValue(hb, 9000)).toBe('2.5 h');
  });
  it('slugifies heartbeat names', () => {
    expect(slugify('Nightly Backup')).toBe('nightly-backup');
    expect(slugify('  Relatório diário (v2)! ')).toBe('relatorio-diario-v2');
    expect(slugify('___')).toBe('');
    expect(slugify('a'.repeat(100)).length).toBe(64);
  });
});

group('alert notifications and slo rules', () => {
  it('follows the API defaults for notify_on', () => {
    expect(defaultNotifyOn('apm')).toEqual(['firing', 'nodata']);
    expect(defaultNotifyOn('heartbeat')).toEqual(['firing', 'nodata']);
    expect(defaultNotifyOn('probe')).toEqual(['firing', 'nodata']);
    expect(defaultNotifyOn('logs')).toEqual(['firing']);
    expect(defaultNotifyOn('slo')).toEqual(['firing']);
    expect(blankRule()).toMatchObject({ notify_on: ['firing', 'nodata'], renotify_every_s: 0, channel_ids: [] });
    expect(switchKind(blankRule(), 'logs').notify_on).toEqual(['firing']);
    expect(switchKind(switchKind(blankRule(), 'logs'), 'probe').notify_on).toEqual(['firing', 'nodata']);
  });
  it('toggles notified states in the API order', () => {
    const r = { ...blankRule(), notify_on: ['nodata'] };
    expect(toggleNotify(r, 'error', true)).toEqual(['nodata', 'error']);
    expect(toggleNotify(r, 'firing', true)).toEqual(['firing', 'nodata']);
    expect(toggleNotify(r, 'nodata', false)).toEqual([]);
    expect(toggleNotify({ kind: 'logs' }, 'error', true)).toEqual(['firing', 'error']);
  });
  it('validates notifications like the API', () => {
    const r = apm('error_rate', 0.1);
    expect(validate({ ...r, notify_on: [] })).toMatch(/at least one/);
    expect(validate({ ...r, renotify_every_s: 600 })).toMatch(/15 minutes/);
    expect(validate({ ...r, renotify_every_s: 3600 })).toBeNull();
  });
  it('describes where and when a rule notifies', () => {
    const channels = [{ id: 'a', name: 'oncall' }, { id: 'b', name: 'team' }];
    expect(describeNotify(apm('error_rate', 0.1))).toBe('Notifies every channel on firing and no data.');
    expect(describeNotify({ ...apm('error_rate', 0.1), notify_on: ['firing', 'nodata', 'error'], channel_ids: ['a', 'x'], renotify_every_s: 3600 }, channels))
      .toBe('Notifies oncall, a deleted channel on firing, no data and error, reminds every hour while firing.');
    expect(describeNotify({ kind: 'logs', notify_on: ['nodata'], renotify_every_s: 3600 })).toBe('Notifies every channel on no data.');
  });
  it('builds the rule of "Notify when it breaches"', () => {
    const slo = { id: '0123456789abcdef', name: 'Checkout availability', environment: 'production' };
    const r = sloAlertRule(slo, 'page', ['production']);
    expect(r).toMatchObject({ kind: 'slo', severity: 'critical', environment: 'production', op: '>=', threshold: 1, notify_on: ['firing'], config: { slo: slo.id, metric: 'page' } });
    expect(r.name).toBe('Checkout availability fast burn');
    expect(validate(r)).toBeNull();
    expect(sloAlertRule(slo, 'ticket', [])).toMatchObject({ severity: 'warning', environment: '', config: { metric: 'ticket' } });
    expect(validate({ ...r, config: { ...r.config, slo: '' } })).toMatch(/SLO/);
    expect(validate({ ...r, config: { ...r.config, metric: 'cpu' } })).toMatch(/page or the ticket/);
    expect(describe(r, { [slo.id]: slo.name })).toBe('Checkout availability burns its error budget fast (page)');
    expect(describe({ ...r, config: { ...r.config, metric: 'ticket' }, for_s: 300 })).toBe('the SLO burns its error budget too fast for days (ticket) for 5 min');
    expect(formatValue(r, 1.3876)).toBe('1.39× threshold');
    expect(unitOf(r)).toBe('× threshold');
  });
  it('maps slo names by id only when there are slo rules', async () => {
    expect(await sloNames([{ kind: 'apm' }], () => { throw new Error('not called'); })).toEqual({});
    expect(await sloNames([{ kind: 'slo' }], async () => [{ id: 'a', name: 'A' }])).toEqual({ a: 'A' });
    expect(await sloNames([{ kind: 'slo' }], async () => { throw new Error('down'); })).toEqual({});
  });
});
