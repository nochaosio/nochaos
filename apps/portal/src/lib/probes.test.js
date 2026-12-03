import { describe, expect, it } from 'vitest';
import {
  probeBody,
  allowedIntervals, blankModule, bucketState, fillBuckets, certDays, certKind, duration, every, filterProbes, guessProber, headersText,
  labelsText, moduleSummary, probesAtLimit, parseCodes, parseHeaders, parseLabels, phaseSeries, probeState, stateCounts, strip, uptimeKind, uptimeText,
} from './probes.js';

const probe = (over = {}) => ({ name: 'api', target: 'https://api.example.com', prober: 'http', enabled: true, last_success: true, labels: {}, environment: '', summary: { recent: [] }, ...over });

describe('probes', () => {
  it('treats max_probes 0 as no limit', () => {
    expect(probesAtLimit({ max_probes: 0 }, 0)).toBe(false);
    expect(probesAtLimit({ max_probes: 0 }, 50)).toBe(false);
    expect(probesAtLimit({ max_probes: 3 }, 2)).toBe(false);
    expect(probesAtLimit({ max_probes: 3 }, 3)).toBe(true);
    expect(probesAtLimit(undefined, 9)).toBe(false);
  });

  it('derives the state of a probe', () => {
    expect(probeState(probe({ enabled: false }))).toBe('paused');
    expect(probeState(probe({ last_success: null }))).toBe('pending');
    expect(probeState(probe({ last_success: false }))).toBe('down');
    expect(probeState(probe())).toBe('up');
    expect(probeState(probe({ summary: { recent: [{ success: false }, { success: true }] } }))).toBe('degraded');
  });

  it('formats uptime with the precision that matters', () => {
    expect(uptimeText(null)).toBe('—');
    expect(uptimeText(100)).toBe('100%');
    expect(uptimeText(99.951)).toBe('99.95%');
    expect(uptimeText(97.25)).toBe('97.3%');
    expect([uptimeKind(99.95), uptimeKind(99.5), uptimeKind(90), uptimeKind(null)]).toEqual(['ok', 'warn', 'error', '']);
  });

  it('counts certificate days and colors them', () => {
    const now = Date.parse('2026-11-06T00:00:00Z');
    expect(certDays('2026-11-16T12:00:00Z', now)).toBe(10);
    expect(certDays(null, now)).toBeNull();
    expect([certKind(3), certKind(10), certKind(60), certKind(null)]).toEqual(['error', 'warn', 'ok', '']);
  });

  it('pads strips to a fixed width, oldest first', () => {
    const s = strip([{ success: true }, { success: false }], 4);
    expect(s).toEqual([null, null, { success: true }, { success: false }]);
    expect(strip(Array(40).fill({ success: true }), 30)).toHaveLength(30);
  });

  it('classifies buckets', () => {
    expect(bucketState({ checks: 0, failures: 0 })).toBe('empty');
    expect(bucketState({ checks: 5, failures: 0 })).toBe('ok');
    expect(bucketState({ checks: 5, failures: 2 })).toBe('partial');
    expect(bucketState({ checks: 5, failures: 5 })).toBe('down');
  });

  it('writes durations and intervals', () => {
    expect([duration(42), duration(720), duration(3 * 3600 + 300), duration(2 * 86400 + 4 * 3600), duration(null)])
      .toEqual(['42 s', '12 min', '3 h 5 min', '2 d 4 h', '—']);
    expect([every(30), every(300), every(7200), every(45)]).toEqual(['30 s', '5 min', '2 h', '45 s']);
    expect(allowedIntervals(60).every(([v]) => v >= 60)).toBe(true);
  });

  it('builds chart series only for phases that happened', () => {
    const series = phaseSeries([{ at: '2026-11-06T00:00:00Z', phases: { connect_ms: 10, processing_ms: 80 } }]);
    expect(series.map((s) => s.name)).toEqual(['Connect', 'Server']);
    expect(series[0].points[0]).toEqual([Date.parse('2026-11-06T00:00:00Z') / 1000, 10]);
  });

  it('summarizes modules in one line', () => {
    expect(moduleSummary({ prober: 'http', config: { http: { method: 'POST', proxy_url: 'http://p', valid_status_codes: [200, 401] } } }))
      .toBe('POST, expects 200, 401, via proxy');
    expect(moduleSummary({ prober: 'tcp', config: { tcp: { tls: true, query_response: [{}, {}] } } })).toBe('TLS handshake, 2-step dialogue');
    expect(moduleSummary({ prober: 'icmp', config: { icmp: { count: 5, max_loss_percent: 20 } } })).toBe('5 pings, max 20% loss');
    expect(moduleSummary({ prober: 'dns', config: { dns: { query_type: 'MX', fail_if_no_answer: true } } })).toBe('MX at 1.1.1.1, needs an answer');
  });

  it('copies a built-in module into an editable one', () => {
    const src = { name: 'http_2xx', prober: 'http', description: 'd', config: { http: { method: 'GET' } } };
    const copy = blankModule('http', src);
    expect(copy.name).toBe('http-2xx-custom');
    copy.config.http.method = 'POST';
    expect(src.config.http.method).toBe('GET');
    expect(blankModule('dns').config.dns.query_type).toBe('A');
  });

  it('parses the form fields', () => {
    expect(parseHeaders('Authorization: Bearer x\nX-Empty:\nbad line\n: no name')).toEqual({ Authorization: 'Bearer x', 'X-Empty': '' });
    expect(headersText({ A: '1', B: '2' })).toBe('A: 1\nB: 2');
    expect(parseCodes('200, 301 302 abc 700')).toEqual([200, 301, 302]);
    expect(parseLabels('team=api, tier = gold, broken')).toEqual({ team: 'api', tier: 'gold' });
    expect(labelsText({ team: 'api' })).toBe('team=api');
    expect([guessProber('https://x.io'), guessProber('db:5432'), guessProber('example.com'), guessProber('8.8.8.8')]).toEqual(['http', 'tcp', null, null]);
  });

  it('filters and sorts down first', () => {
    const list = [
      probe({ name: 'b-up' }),
      probe({ name: 'a-down', last_success: false }),
      probe({ name: 'paused', enabled: false }),
      probe({ name: 'db', prober: 'tcp', target: 'db:5432', labels: { team: 'data' } }),
    ];
    expect(filterProbes(list).map((p) => p.name)).toEqual(['a-down', 'b-up', 'db', 'paused']);
    expect(filterProbes(list, { prober: 'tcp' }).map((p) => p.name)).toEqual(['db']);
    expect(filterProbes(list, { q: 'team=data' }).map((p) => p.name)).toEqual(['db']);
    expect(filterProbes(list, { state: 'down' }).map((p) => p.name)).toEqual(['a-down']);
    expect(stateCounts(list)).toEqual({ up: 2, down: 1, degraded: 0, pending: 0, paused: 1 });
  });

  it('fills the missing buckets of a range', () => {
    const b = [{ at: '2026-11-06T10:10:00Z', checks: 5, failures: 1 }];
    const out = fillBuckets(b, '2026-11-06T10:00:00Z', '2026-11-06T10:30:00Z', 300);
    expect(out).toHaveLength(6);
    expect(out[2]).toBe(b[0]);
    expect(out[0]).toEqual({ at: '2026-11-06T10:00:00.000Z', checks: 0, failures: 0 });
  });
  it('sends only the editable fields of a probe (a list row carries summary and prober)', () => {
    const row = { id: 'p1', name: 'site', target: 'https://example.com', module: 'http_2xx', interval_s: 60, timeout_s: 5, environment: 'production', labels: { a: '1' }, enabled: true,
      summary: { recent: [] }, prober: 'http', last_run_at: '2026-11-08T00:00:00Z', created_at: 'x', updated_at: 'y' };
    expect(probeBody(row, { team: 'web' })).toEqual({ name: 'site', target: 'https://example.com', module: 'http_2xx', interval_s: 60, timeout_s: 5, environment: 'production', labels: { team: 'web' }, enabled: true });
    expect('enabled' in probeBody({ name: 'n' }, {})).toBe(false);
  });
});
