import { describe, expect, it } from 'vitest';
import { showPoints, xRange } from './timechart.js';

describe('time chart helpers', () => {
  it('keeps a real range', () => {
    expect(xRange(100, 400, 60)).toEqual([100, 400]);
  });
  it('opens a single timestamp by three buckets each side', () => {
    expect(xRange(1000, 1000, 60)).toEqual([820, 1180]);
    expect(xRange(1000, 1000, 300)).toEqual([100, 1900]);
    expect(xRange(1000, 1000, 0)).toEqual([820, 1180]);
  });
  it('draws points when a line cannot be drawn', () => {
    expect(showPoints(1)).toBe(true);
    expect(showPoints(2)).toBe(true);
    expect(showPoints(3)).toBe(false);
  });
});
