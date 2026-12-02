import { describe, expect, it } from 'vitest';
import { groupLabels, missingGroupLabels } from './promgroup.js';

describe('PromQL by-labels', () => {
  it('lists the labels of every by clause', () => {
    expect(groupLabels('sum by (service_name,direction) (sum_over_time(x[10m])) / 60')).toEqual(['service_name', 'direction']);
    expect(groupLabels('sum by(a) (x) + sum by (a, b) (y)')).toEqual(['a', 'b']);
    expect(groupLabels('rate(x[5m])')).toEqual([]);
  });
  it('finds a by label no series has', () => {
    const result = [{ metric: { service_name: 'a' } }, { metric: { service_name: 'b' } }];
    expect(missingGroupLabels('sum by (service_name,direction) (x)', result)).toEqual(['direction']);
    expect(missingGroupLabels('sum by (service_name) (x)', result)).toEqual([]);
    expect(missingGroupLabels('sum by (direction) (x)', [])).toEqual([]);
  });
});
