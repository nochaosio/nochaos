import { describe, expect, it } from 'vitest';
import { ALERT_TEMPLATE, alertsOnly } from './alertscode.js';

describe('alerts as code', () => {
  it('accepts plans of alert rules only', () => {
    expect(alertsOnly({ items: [{ kind: 'AlertRule', action: 'create' }, { kind: 'AlertRule', action: 'unchanged' }] })).toBe('');
    expect(alertsOnly({ items: [] })).toMatch(/no alert rule/);
    expect(alertsOnly({ items: [{ kind: 'AlertRule', action: 'create' }, { kind: 'Dashboard', action: 'create' }] })).toMatch(/Dashboard/);
    expect(alertsOnly({ items: [{ kind: 'AlertRule', action: 'delete' }] })).toMatch(/never deletes/);
  });
  it('ships a template that is one AlertRule', () => {
    expect(ALERT_TEMPLATE).toMatch(/^apiVersion: nochaos\.io\/v1\nkind: AlertRule\n/);
  });
});
