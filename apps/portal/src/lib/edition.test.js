import { describe, expect, it } from 'vitest';
import { accountLabel, limitOf, retentionDays, rumLimits, usedOf } from './edition.js';
import { pathOn } from './features.js';

const community = { edition: 'community', limits: { max_members: 0, max_environments: 0, max_alert_rules: 0, retention_days: {}, rum: { replay: true, max_session_bytes: 16777216, max_session_hours: 4 } } };
const limited = { limits: { max_members: 8, max_environments: 3, retention_days: { metrics: 30, sessions: 7 }, rum: { replay: true } } };

describe('edition', () => {
  it('shows core screens', () => {
    expect(pathOn(community, '/members')).toBe(true);
    expect(pathOn(community, '/')).toBe(true);
  });

  it('reads limits, zero meaning none', () => {
    expect(limitOf(community, 'max_members')).toBe(0);
    expect(limitOf(limited, 'max_members')).toBe(8);
    expect(retentionDays(community, 'metrics')).toBe(0);
    expect(retentionDays(limited, 'metrics')).toBe(30);
    expect(usedOf(community, 4, 'max_environments')).toBe('4');
    expect(usedOf(limited, 2, 'max_environments')).toBe('2 of 3');
    expect(rumLimits(community)).toEqual({ replay: true, maxSessionBytes: 16777216, maxSessionHours: 4 });
  });

  it('labels what the account runs on', () => {
    expect(accountLabel(community)).toBe('Community edition');
  });
});
