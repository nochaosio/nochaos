import { describe, expect, it } from 'vitest';
import { visibleNav, pathOn } from './features.js';
import { flowFrameSrc, flowUnavailable } from './flow.js';
import { NAV, SETTINGS_NAV, flattenNav, isSettingsPath } from './nav.js';

const me = (modules) => ({ modules });
const menuPaths = (account) => visibleNav(NAV, account).flatMap(([, , items]) => items.map(([to]) => to));

describe('telemetry flow', () => {
  it('shows the menu entry only when the module is on', () => {
    expect(menuPaths(me({ flow: true }))).toContain('/flow');
    expect(menuPaths(me({ flow: false }))).not.toContain('/flow');
    // Missing state: the module fails closed, like the API.
    expect(menuPaths(me({}))).not.toContain('/flow');
    expect(menuPaths(null)).not.toContain('/flow');
  });

  it('lists the page in the main menu, at the end of Explore, and in search only when on', () => {
    const explore = NAV.find(([id]) => id === 'explore');
    expect(explore[2].map(([to]) => to).at(-1)).toBe('/flow');
    expect(NAV.find(([id]) => id === 'home')[2].map(([to]) => to)).toEqual(['/']);
    // Not in settings any more: one entry, in the product menu.
    expect(SETTINGS_NAV.flatMap(([, items]) => items.map(([to]) => to))).not.toContain('/flow');
    expect(isSettingsPath('/flow')).toBe(false);
    const search = (account) => flattenNav((p) => pathOn(account, p)).map((p) => p.path);
    expect(search(me({ flow: true }))).toContain('/flow');
    expect(search(me({ apm: true }))).not.toContain('/flow');
  });

  it('opens the route only with the module on', () => {
    expect(pathOn(me({ flow: true }), '/flow')).toBe(true);
    expect(pathOn(me({ flow: false }), '/flow')).toBe(false);
    expect(pathOn(me({ flow: false }), '/flowers')).toBe(true);
  });

  it('frames the canvas by default and the panels on request', () => {
    expect(flowFrameSrc(null)).toBe('/flow-lab/canvas');
    expect(flowFrameSrc('panels')).toBe('/flow-lab/?view=panels');
    expect(flowFrameSrc('other')).toBe('/flow-lab/canvas');
  });

  it('turns every health answer into a next step', () => {
    expect(flowUnavailable(200)).toBeNull();
    expect(flowUnavailable(404)).toMatchObject({ retry: false });
    expect(flowUnavailable(401).hint).toMatch(/Sign in/);
    for (const status of [502, 503, 504]) expect(flowUnavailable(status)).toMatchObject({ title: 'Telemetry flow is starting or unavailable', retry: true });
    expect(flowUnavailable(0)).toMatchObject({ retry: true });
    for (const status of [0, 401, 404, 500, 503]) {
      const { title, hint } = flowUnavailable(status);
      expect(`${title} ${hint}`).not.toMatch(/·/);
      expect(hint.length).toBeLessThanOrEqual(70);
    }
  });
});
