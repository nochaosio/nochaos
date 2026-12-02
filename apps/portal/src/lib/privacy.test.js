import { describe, expect, it } from 'vitest';
import { activeCount, checkCustom, checkDropKey } from './privacy.js';

describe('privacy helpers', () => {
  it('validates custom rules', () => {
    const rules = [{ name: 'email' }];
    expect(checkCustom(rules, 'account_id', 'ACC-\\d{6}')).toBeNull();
    expect(checkCustom(rules, 'email', 'x+')).toMatch(/exists/);
    expect(checkCustom(rules, 'Bad Name', 'x')).toMatch(/Name/);
    expect(checkCustom(rules, 'ok_name', '(')).toMatch(/Invalid/);
    expect(checkCustom(rules, 'ok_name', 'a*')).toMatch(/empty/);
    expect(checkCustom(rules, 'ok_name', '')).toMatch(/1 to 300/);
  });
  it('validates attribute keys', () => {
    expect(checkDropKey([], 'http.request.header.cookie')).toBeNull();
    expect(checkDropKey([], 'tenant.id')).toMatch(/required/);
    expect(checkDropKey(['a.b'], 'a.b')).toMatch(/Already/);
    expect(checkDropKey([], 'has space')).toMatch(/letters/);
  });
  it('counts active controls', () => {
    expect(activeCount({ rules: [{ enabled: true }, { enabled: false }], drop_keys: ['x'] })).toBe(2);
    expect(activeCount(null)).toBe(0);
  });
});
