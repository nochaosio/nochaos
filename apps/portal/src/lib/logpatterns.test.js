import { describe, expect, it } from 'vitest';
import { barWidth, eventText, explorerLink, explorerQuery, literalWords, patternBadges, seriesPoints, severityMeta, templateParts } from './logpatterns.js';

describe('templateParts', () => {
  it('splits wildcards and placeholders from literal text', () => {
    expect(templateParts('GET <*> in <num> ms')).toEqual([
      { kind: 'lit', text: 'GET ' },
      { kind: 'wild', name: '*', text: '<*>' },
      { kind: 'lit', text: ' in ' },
      { kind: 'ph', name: 'num', text: '<num>' },
      { kind: 'lit', text: ' ms' },
    ]);
  });
  it('keeps unknown angle brackets as text', () => {
    expect(templateParts('List<String> empty')).toEqual([{ kind: 'lit', text: 'List<String> empty' }]);
    expect(templateParts('<html> <ip>')).toEqual([{ kind: 'lit', text: '<html> ' }, { kind: 'ph', name: 'ip', text: '<ip>' }]);
  });
  it('handles empty and nullish input', () => {
    expect(templateParts('')).toEqual([]);
    expect(templateParts(null)).toEqual([]);
  });
});

describe('explorer links', () => {
  it('picks the longest literal words', () => {
    expect(literalWords('payment provider timeout after <num> ms')).toEqual(['provider', 'payment', 'timeout']);
    expect(literalWords('<*> <num> ok')).toEqual([]);
  });
  it('builds a LogsQL query scoped by service.name with escaped values', () => {
    expect(explorerQuery({ service: 'check"out', template: 'cache miss for key <*>' })).toBe('service.name:="check\\"out" AND "cache" AND "miss" AND "for"');
  });
  it('links to /logs with the pattern environment and range', () => {
    const url = explorerLink({ service: 'cart', environment: 'production', template: 'cart updated' }, '6h');
    const q = new URLSearchParams(url.split('?')[1]);
    expect(url.startsWith('/logs?')).toBe(true);
    expect(q.get('q')).toBe('service.name:="cart" AND "updated" AND "cart"');
    expect(q.get('env')).toBe('production');
    expect(q.get('range')).toBe('6h');
    expect(new URLSearchParams(explorerLink({ service: 's', template: '' }, '1h').split('?')[1]).has('range')).toBe(false);
  });
});

describe('badges and events', () => {
  it('flags new and surging patterns', () => {
    expect(patternBadges({}).length).toBe(0);
    expect(patternBadges({ is_new: true, surging: true }).map((b) => b.label)).toEqual(['NEW', 'SURGE']);
  });
  it('describes surge evidence', () => {
    expect(eventText({ kind: 'surge', detail: { count: 60, share: 0.43, baseline_share: 0.024, ratio: 17.9 } }))
      .toBe("Surge: 60 lines in one minute, 43% of the service's logs, baseline 2.4%, 17.9×");
    expect(eventText({ kind: 'surge', detail: {} })).toBe("Surge: ? lines in one minute, — of the service's logs");
    expect(eventText({ kind: 'new' })).toMatch(/^New pattern/);
  });
  it('maps severities with a fallback', () => {
    expect(severityMeta('error').color).toBe('var(--error)');
    expect(severityMeta('whatever').id).toBe('unset');
  });
});

describe('series and bars', () => {
  it('extracts a column of the detail series', () => {
    expect(seriesPoints([[60, 3, 300], [120, 4, 400]], 2)).toEqual([[60, 300], [120, 400]]);
    expect(seriesPoints(null, 1)).toEqual([]);
  });
  it('bounds bar widths', () => {
    expect(barWidth(5, 10)).toBe(50);
    expect(barWidth(20, 10)).toBe(100);
    expect(barWidth(1, 0)).toBe(0);
  });
});
