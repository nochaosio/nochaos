import { describe, expect, it } from 'vitest';
import { applyPick, enterPicks, growTo, logsContext, promContext, rank } from './autocomplete.js';

const at = (s) => [s.replace('|', ''), s.indexOf('|')];

describe('logs autocomplete', () => {
  it('knows when a field or a value is typed', () => {
    expect(logsContext(...at('serv|'))).toMatchObject({ kind: 'field', prefix: 'serv' });
    expect(logsContext(...at('error AND |'))).toMatchObject({ kind: 'field', prefix: '' });
    expect(logsContext(...at('service.name:="fro|'))).toMatchObject({ kind: 'value', field: 'service.name', prefix: 'fro', quoted: true });
    expect(logsContext(...at('level:er|'))).toMatchObject({ kind: 'value', field: 'level', prefix: 'er', quoted: false });
    expect(logsContext(...at('_time:5|'))).toMatchObject({ kind: 'field' }); // durations are not field values
  });

  it('writes field:=" for a field and quotes values', () => {
    let [t, p] = at('serv|');
    let r = applyPick(t, p, logsContext(t, p), 'service.name', 'logs');
    expect(r.text).toBe('service.name:="');
    r = applyPick(r.text, r.pos, logsContext(r.text, r.pos), 'frontend', 'logs');
    expect(r.text).toBe('service.name:="frontend"');
    expect(r.pos).toBe(r.text.length);
    [t, p] = at('level:er| AND x');
    expect(applyPick(t, p, logsContext(t, p), 'error', 'logs').text).toBe('level:="error" AND x');
    [t, p] = at('msg:="a|');
    expect(applyPick(t, p, logsContext(t, p), 'say "hi"', 'logs').text).toBe('msg:="say \\"hi\\""');
  });
});

describe('metrics autocomplete', () => {
  it('knows metrics, labels, label values and grouping labels', () => {
    expect(promContext(...at('rate(http_req|'))).toMatchObject({ kind: 'metric', prefix: 'http_req' });
    expect(promContext(...at('http_requests_total{ser|'))).toMatchObject({ kind: 'label', metric: 'http_requests_total', prefix: 'ser' });
    expect(promContext(...at('up{job="a", serv|'))).toMatchObject({ kind: 'label', metric: 'up', prefix: 'serv' });
    expect(promContext(...at('up{service_name="che|'))).toMatchObject({ kind: 'labelValue', metric: 'up', label: 'service_name', prefix: 'che' });
    expect(promContext(...at('up{job="a",service_name=~"x|'))).toMatchObject({ kind: 'labelValue', label: 'service_name', prefix: 'x' });
    expect(promContext(...at('sum by (serv|'))).toMatchObject({ kind: 'label', grouping: true, prefix: 'serv' });
  });

  it('writes label=" and closes values', () => {
    let [t, p] = at('up{ser|}');
    let r = applyPick(t, p, promContext(t, p), 'service_name', 'prom');
    expect(r.text).toBe('up{service_name="}');
    r = applyPick(r.text, r.pos, promContext(r.text, r.pos), 'checkout', 'prom');
    expect(r.text).toBe('up{service_name="checkout"}');
    [t, p] = at('sum by (serv|)');
    expect(applyPick(t, p, promContext(t, p), 'service_name', 'prom').text).toBe('sum by (service_name)');
  });
});

describe('helpers', () => {
  it('ranks prefix matches first and drops exact ones', () => {
    expect(rank(['checkout', 'cart', 'payment-check', 'check'], 'check')).toEqual(['checkout', 'payment-check']);
    expect(rank(['a', 'b'], '', 1)).toEqual(['a']);
  });
  it('grows between bounds', () => {
    expect([growTo(10), growTo(80), growTo(900)]).toEqual([34, 80, 200]);
  });
});

describe('event search suggestions', () => {
  it('completes the word under the cursor', async () => {
    const { textContext } = await import('./autocomplete.js');
    expect(textContext('payment fai', 11)).toEqual({ kind: 'term', prefix: 'fai', start: 8 });
    expect(textContext('x ', 2).prefix).toBe('');
  });
  it('suggests facet values first, then words and attribute values of events', async () => {
    const { eventTerms, rank } = await import('./autocomplete.js');
    const terms = eventTerms(
      [{ title: 'Payment declined for order A-01487', body: '{"country":"AR","tags":["team:payments"],"amount":82.4}' }],
      { type: [{ value: 'payment.failed', n: 5 }], source: [{ value: 'worker', n: 9 }] },
    );
    expect(terms.slice(0, 2)).toEqual(['worker', 'payment.failed']);
    expect(terms).toContain('A-01487');
    expect(terms).toContain('team:payments');
    expect(terms).not.toContain('82.4');
    expect(rank(terms, 'pay')).toEqual(['payment.failed', 'Payment', 'team:payments']);
  });
});

describe('Enter with the suggestion list open', () => {
  it('picks the suggestion in LogsQL and PromQL, like an editor', () => {
    expect(enterPicks('logs', false)).toBe(true);
    expect(enterPicks('prom', false)).toBe(true);
  });

  it('runs a free-text search as typed unless an arrow moved through the list', () => {
    expect(enterPicks('text', false)).toBe(false);
    expect(enterPicks('text', true)).toBe(true);
  });
});
