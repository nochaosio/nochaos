import { describe, expect, it } from 'vitest';
import { ApiError } from '../api.js';
import { isSignedOut, retryDelay } from './session.js';

describe('session bootstrap', () => {
  it('only a 401 signs out', () => {
    expect(isSignedOut(new ApiError(401, 'unauthorized'))).toBe(true);
    for (const s of [500, 502, 503, 504, 429, 403]) expect(isSignedOut(new ApiError(s, 'x'))).toBe(false);
    expect(isSignedOut(new TypeError('Failed to fetch'))).toBe(false);
    expect(isSignedOut(undefined)).toBe(false);
  });
  it('backs off up to 15 s', () => {
    expect([0, 1, 2, 3, 4, 10].map(retryDelay)).toEqual([1000, 2000, 4000, 8000, 15000, 15000]);
  });
});
