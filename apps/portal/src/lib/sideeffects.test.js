import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// `maybe?.(await api.save(...))` never calls the API when `maybe` is
// undefined: optional calls skip their arguments. That silently dropped
// every incident update. No call may hide a request in an optional call.
function files(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(jsx?|mjs)$/.test(f) && !/\.test\./.test(f) ? [p] : [];
  });
}

describe('requests are never arguments of optional calls', () => {
  it('has no ?.(await ...) or ?.(api. ...)', () => {
    const src = new URL('..', import.meta.url).pathname;
    const bad = files(src).flatMap((f) => readFileSync(f, 'utf8').split('\n').map((l, i) => [f, i + 1, l]))
      .filter(([, , l]) => /\?\.\(\s*(await\b|api\.)/.test(l))
      .map(([f, n, l]) => `${f}:${n}: ${l.trim()}`);
    expect(bad).toEqual([]);
  });
});
