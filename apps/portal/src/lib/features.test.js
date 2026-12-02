import { describe, expect, it } from 'vitest';
import { moduleOf, moduleOn, pathOn, visibleNav } from './features.js';

const me = (modules) => ({ modules });

describe('features', () => {
  it('fails open when the state is missing', () => {
    expect(moduleOn(null, 'apm')).toBe(true);
    expect(moduleOn({}, 'apm')).toBe(true);
    expect(moduleOn(me({ apm: true }), 'infrastructure')).toBe(true);
    expect(moduleOn(me({ infrastructure: false }), 'infrastructure')).toBe(false);
  });

  it('keeps flow off unless the account has it on, and maps its path', () => {
    expect(moduleOn(null, 'flow')).toBe(false);
    expect(moduleOn(me({ apm: true }), 'flow')).toBe(false);
    expect(moduleOn(me({ flow: true }), 'flow')).toBe(true);
    expect(moduleOf('/flow')).toBe('flow');
    expect(moduleOf('/flowx')).toBeNull();
    expect(pathOn(me({}), '/flow')).toBe(false);
    expect(pathOn(me({ flow: true }), '/flow')).toBe(true);
  });

  it('keeps mcp off unless the account has it on', () => {
    expect(moduleOn(null, 'mcp')).toBe(false);
    expect(moduleOn(me({ apm: true }), 'mcp')).toBe(false);
    expect(moduleOn(me({ mcp: true }), 'mcp')).toBe(true);
    expect(pathOn(me({}), '/ai')).toBe(false);
    expect(pathOn(me({ mcp: true }), '/ai')).toBe(true);
  });

  it('maps paths to modules without matching look-alikes', () => {
    expect(moduleOf('/infrastructure/hosts/web-1')).toBe('infrastructure');
    expect(moduleOf('/services/checkout')).toBe('apm');
    expect(moduleOf('/service-map')).toBe('apm');
    expect(moduleOf('/dashboards')).toBeNull(); // core: dashboards mix every signal
    expect(moduleOf('/alerts/new')).toBe('alerts');
    expect(moduleOf('/deployments/abc')).toBe('deployments');
    expect(moduleOf('/failure-patterns')).toBe('apm');
    expect(moduleOf('/log-patterns/abc')).toBe('logs');
    expect(moduleOf('/slos/new')).toBe('slo');
    expect(moduleOf('/schema')).toBe('schema');
    expect(moduleOf('/schemax')).toBeNull();
    expect(moduleOf('/')).toBeNull();
    expect(moduleOf('/environments')).toBeNull();
    expect(moduleOf('/eventsx')).toBeNull();
    expect(moduleOf('/servicesx')).toBeNull();
  });

  it('keeps core paths whatever the flags say', () => {
    const allOff = me({ apm: false, infrastructure: false, logs: false, metrics: false, events: false, alerts: false, slo: false });
    for (const p of ['/', '/setup', '/environments', '/api-keys', '/privacy', '/members', '/audit-log', '/schema']) {
      expect(pathOn(allOff, p)).toBe(true);
    }
    expect(pathOn(allOff, '/traces/abc')).toBe(false);
  });

  it('drops switched-off items and empty sections', () => {
    const nav = [
      [null, [['/', 'Overview'], ['/alerts', 'Alerts']]],
      ['Infrastructure', [['/infrastructure/hosts', 'Hosts'], ['/infrastructure/kubernetes', 'Kubernetes']]],
      ['Metrics', [['/metrics', 'Metrics explorer'], ['/dashboards', 'Dashboards']]],
    ];
    const out = visibleNav(nav, me({ infrastructure: false, alerts: false }));
    expect(out.map(([s]) => s)).toEqual([null, 'Metrics']);
    expect(out[0][1].map(([to]) => to)).toEqual(['/']);
    expect(visibleNav(nav, null)).toEqual(nav);
  });
});

describe('visibleNav with section ids', () => {
  it('filters the item list in last position', () => {
    const nav = [['home', null, [['/', 'Overview'], ['/alerts', 'Alerts']]], ['logs', 'Logs', [['/logs', 'Log explorer']]]];
    const out = visibleNav(nav, me({ alerts: false, logs: false }));
    expect(out).toEqual([['home', null, [['/', 'Overview']]]]);
  });

  it('keeps synthetics off unless the flag turns it on, like the API', () => {
    expect(moduleOn({ modules: {} }, 'synthetics')).toBe(false);
    expect(moduleOn({ modules: { synthetics: true } }, 'synthetics')).toBe(true);
    expect(moduleOf('/probes/123')).toBe('synthetics');
    expect(moduleOf('/probe-modules')).toBe('synthetics');
    expect(pathOn({ modules: {} }, '/probes')).toBe(false);
  });

  it('keeps the AI module off unless the flag turns it on', () => {
    expect(moduleOn({ modules: {} }, 'llm')).toBe(false);
    expect(moduleOn({ modules: { llm: true } }, 'llm')).toBe(true);
    expect(moduleOf('/llm')).toBe('llm');
    expect(moduleOf('/llm-runs')).toBe('llm');
    expect(moduleOf('/llm-prices')).toBe('llm');
    expect(pathOn({ modules: {} }, '/llm-runs')).toBe(false);
  });
});
