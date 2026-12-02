import { describe, expect, it } from 'vitest';
import { CONFIG_KINDS, actionClass, changeCount, changeText, confirmText, errorWhere, exportPath, fileName, guessFormat, planErrors, sortPlan } from './configcode.js';
import { CORE_PATHS } from './features.js';
import { SETTINGS_NAV } from './nav.js';

describe('configuration as code', () => {
  it('builds export paths for everything, a kind and one resource', () => {
    expect(exportPath()).toBe('/api/config/export?format=yaml');
    expect(exportPath({ format: 'json', kind: 'Dashboard' })).toBe('/api/config/export?format=json&kind=Dashboard');
    expect(exportPath({ kind: 'AlertRule', id: 'a b', download: true })).toBe('/api/config/export?format=yaml&kind=AlertRule&id=a+b&download=1');
  });

  it('names downloads', () => {
    expect(fileName()).toBe('nochaos-config.yaml');
    expect(fileName({ format: 'json', kind: 'SLO' })).toBe('nochaos-slo.json');
    expect(fileName({ name: 'checkout' })).toBe('checkout.yaml');
  });

  it('guesses the format from the text or the file name', () => {
    expect(guessFormat('  {"items": []}')).toBe('json');
    expect(guessFormat('[]')).toBe('json');
    expect(guessFormat('apiVersion: nochaos.io/v1')).toBe('yaml');
    expect(guessFormat('', 'a.JSON')).toBe('json');
    expect(guessFormat('{}', 'a.yml')).toBe('yaml');
    expect(guessFormat(null)).toBe('yaml');
  });

  it('orders a plan with deletes first and unchanged last', () => {
    const items = [
      { action: 'unchanged', document: 1 }, { action: 'update', document: 3 }, { action: 'create', document: 2 }, { action: 'delete' },
    ];
    expect(sortPlan(items).map((i) => i.action)).toEqual(['delete', 'create', 'update', 'unchanged']);
    expect(actionClass('delete')).toBe('error');
    expect(actionClass('unchanged')).toBe('');
    expect(changeCount({ create: 1, update: 2, delete: 3, unchanged: 9 })).toBe(6);
  });

  it('writes changes as one line each', () => {
    expect(changeText({ path: 'title', from: 'A', to: 'B' })).toBe('title: "A" -> "B"');
    expect(changeText({ path: 'tags[1]', to: 'x' })).toBe('tags[1] added: "x"');
    expect(changeText({ path: 'description', from: 'old' })).toBe('description removed (was "old")');
    expect(changeText({ path: 'panels[0]', from: { a: 'x'.repeat(100) }, to: 1 })).toMatch(/\.\.\. -> 1$/);
  });

  it('asks before deleting', () => {
    expect(confirmText({ delete: 0 })).toBeNull();
    expect(confirmText({ delete: 1 })).toMatch(/delete 1 resource that/);
    expect(confirmText({ delete: 2 })).toMatch(/2 resources/);
  });

  it('lists errors by document', () => {
    const err = { message: 'x', body: { errors: [{ document: 3, kind: 'AlertRule', name: 'typo', field: 'spec', message: 'unknown field' }] } };
    expect(planErrors(err)).toHaveLength(1);
    expect(errorWhere(planErrors(err)[0])).toBe('document 3, AlertRule typo, spec');
    expect(planErrors(new Error('network'))).toEqual([{ message: 'network' }]);
    expect(planErrors(null)).toEqual([]);
  });

  it('is a core settings page with every kind of the API', () => {
    expect(CORE_PATHS).toContain('/config-as-code');
    const org = SETTINGS_NAV.find(([name]) => name === 'Organization')[1];
    expect(org.some(([path]) => path === '/config-as-code')).toBe(true);
    expect(CONFIG_KINDS.map(([k]) => k)).toEqual(['AccessProfile', 'NotificationChannel', 'SLO', 'ProbeModule', 'Probe', 'Dashboard', 'Notebook', 'AlertRule', 'Heartbeat']);
  });
});
