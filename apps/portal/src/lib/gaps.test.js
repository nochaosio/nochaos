import { describe, expect, it } from 'vitest';
import {
  ALL, anomalySeries, anomalyText, defaultValue, duration, exportFileName, filterCatalog, funnelBars, funnelQueryText, incidentDuration,
  incidentKind, markdownBlocks, markdownInline, move, newCell, scoreKind, substituteVars, varOptions, varsFromParams,
} from './gaps.js';

const vars = [
  { name: 'service', kind: 'query', include_all: true, default: ALL },
  { name: 'service_name', kind: 'custom', values: ['api'] },
  { name: 'country', kind: 'custom', values: ['BR', 'US'] },
];

describe('variables', () => {
  it('substitutes longest names first and both forms', () => {
    const q = substituteVars("x = '$service' AND y = '${service_name}' AND c = '$country'", 'logs', vars, { service: 'checkout' });
    expect(q).toBe("x = 'checkout' AND y = 'api' AND c = 'BR'");
  });
  it('turns All into .* for PromQL and * for the query language', () => {
    expect(substituteVars('up{service_name=~"$service"}', 'metrics', vars, {})).toBe('up{service_name=~".*"}');
    expect(substituteVars("service = '$service'", 'events', vars, {})).toBe("service = '*'");
  });
  it('escapes quotes so a value cannot close the string', () => {
    expect(substituteVars("a = '$country'", 'logs', vars, { country: "x' OR '1'='1" })).toBe("a = 'x\\' OR \\'1\\'=\\'1'");
    expect(substituteVars('up{a="$country"}', 'metrics', vars, { country: 'x"}' })).toBe('up{a="x\\"}"}');
  });
  it('replaces $__range', () => {
    expect(substituteVars('sum_over_time(x[$__range])', 'metrics', [], {}, '6h')).toBe('sum_over_time(x[6h])');
  });
  it('picks defaults and options', () => {
    expect(defaultValue(vars[0])).toBe(ALL);
    expect(defaultValue(vars[2])).toBe('BR');
    expect(defaultValue({ include_all: true })).toBe(ALL);
    expect(varOptions(vars[0], ['a', 'b'])).toEqual([[ALL, 'All'], ['a', 'a'], ['b', 'b']]);
    expect(varOptions(vars[2])).toEqual([['BR', 'BR'], ['US', 'US']]);
  });
  it('reads var- params and names export files', () => {
    expect(varsFromParams(new URLSearchParams('var-service=api&range=1h&var-env=prod'))).toEqual({ service: 'api', env: 'prod' });
    expect(exportFileName('Checkout health (prod)')).toBe('checkout-health-prod.dashboard.json');
    expect(exportFileName('')).toBe('dashboard.dashboard.json');
  });
});

describe('funnels', () => {
  it('draws bars relative to the first step with drop-offs', () => {
    const bars = funnelBars({ kind: 'funnel', rows: [{ step: 'A', count: 200, of_first: 100 }, { step: 'B', count: 50, of_first: 25, of_prev: 25 }] });
    expect(bars[1]).toMatchObject({ share: 0.25, dropped: 150, ofPrev: 25 });
    expect(bars[0].ofPrev).toBeNull();
    expect(funnelBars({ kind: 'table' })).toEqual([]);
  });
  it('writes the query of the builder', () => {
    expect(funnelQueryText({ field: 'user_id', steps: [{ name: "It's", where: "type = 'a'" }, { where: "type = 'b'" }], where: " country = 'BR' " }))
      .toBe("funnel(user_id, WHERE type = 'a' AS 'It\\'s', WHERE type = 'b' AS 'Step 2') FROM events WHERE country = 'BR'");
  });
});

describe('anomalies', () => {
  it('describes the change', () => {
    expect(anomalyText({ current: 0.3, baseline: 0.01 })).toBe('30x the usual');
    expect(anomalyText({ current: 2.5, baseline: 1 })).toBe('2.5x the usual');
    expect(anomalyText({ current: 2, baseline: 10 })).toBe('80% below usual');
    expect(anomalyText({ current: 1, baseline: 0 })).toBe('from zero');
  });
  it('builds the band series', () => {
    const s = anomalySeries({ label: 'Error rate', points: [[1, 0.1], [2, 0.2]], verdict: { high: 0.05, low: -0.01 } });
    expect(s.map((x) => x.name)).toEqual(['Error rate', 'usual high', 'usual low']);
    expect(s[2].points).toEqual([[1, 0], [2, 0]]);
  });
});

describe('incidents and catalog', () => {
  it('formats durations', () => {
    expect(duration(42)).toBe('42 s');
    expect(duration(125 * 60)).toBe('2 h 05 min');
    expect(duration(3 * 86400 + 7200)).toBe('3 d 2 h');
    expect(duration(null)).toBe('—');
    expect(incidentDuration({ started_at: '2026-11-20T10:00:00Z', resolved_at: '2026-11-20T10:30:00Z' })).toBe('30 min');
  });
  it('maps kinds and scores', () => {
    expect(incidentKind('sev1')).toBe('error');
    expect(incidentKind('resolved')).toBe('ok');
    expect([scoreKind(90), scoreKind(55), scoreKind(10)]).toEqual(['ok', 'warn', 'error']);
  });
  it('filters the catalog', () => {
    const rows = [{ entry: { service: 'checkout', team: 'payments', tags: ['pci'] } }, { entry: { service: 'search', team: 'growth', tags: [] } }];
    expect(filterCatalog(rows, 'PCI').map((r) => r.entry.service)).toEqual(['checkout']);
    expect(filterCatalog(rows, '')).toHaveLength(2);
  });
});

describe('notebook markdown', () => {
  it('splits blocks', () => {
    const b = markdownBlocks('# Title\nsome text\nmore\n\n- a\n- b\n1. one\n> quote\n```\ncode <b>\n```');
    expect(b.map((x) => x.type)).toEqual(['h', 'p', 'ul', 'ol', 'quote', 'code']);
    expect(b[1].text).toBe('some text more');
    expect(b[2].items).toEqual(['a', 'b']);
    expect(b[5].text).toBe('code <b>');
  });
  it('keeps only http links', () => {
    const parts = markdownInline('**bold** and [ok](https://x.io) and [bad](javascript:alert(1)) `c`');
    expect(parts.find((p) => p.t === 'a')).toEqual({ t: 'a', v: 'ok', href: 'https://x.io' });
    expect(parts.filter((p) => p.t === 'a')).toHaveLength(1);
    expect(parts[0]).toEqual({ t: 'b', v: 'bold' });
  });
  it('creates cells and moves them', () => {
    expect(newCell('query', 'events').query).toMatch(/FROM events/);
    expect(newCell().kind).toBe('markdown');
    expect(move([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
    expect(move([1, 2], 0, -1)).toEqual([1, 2]);
  });
});
