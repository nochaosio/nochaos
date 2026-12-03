import { describe, expect, it } from 'vitest';
import { bytes, examplePath, fromView, validate, EMPTY_DESTINATION } from './dataExport.js';

const good = { ...EMPTY_DESTINATION, endpoint: 's3.us-east-1.amazonaws.com', region: 'us-east-1', bucket: 'acme-telemetry', prefix: 'nochaos/prod', access_key_id: 'AKIA' };

describe('data export form', () => {
  it('accepts a complete destination', () => {
    expect(validate(good, 'secret', false)).toBeNull();
    expect(validate(good, '', true)).toBeNull(); // the stored secret is kept
  });
  it('mirrors the API checks', () => {
    expect(validate({ ...good, endpoint: '' }, 's', false)).toMatch(/Endpoint/);
    expect(validate({ ...good, endpoint: 's3.example.com/path' }, 's', false)).toMatch(/host/);
    expect(validate({ ...good, endpoint: '<account-id>.r2.cloudflarestorage.com' }, 's', false)).toMatch(/host/);
    expect(validate({ ...good, bucket: 'Acme' }, 's', false)).toMatch(/Bucket/);
    expect(validate({ ...good, prefix: 'a/../b' }, 's', false)).toMatch(/Folder/);
    expect(validate({ ...good, access_key_id: '' }, 's', false)).toMatch(/Access key/);
    expect(validate(good, '', false)).toMatch(/Secret/);
    expect(validate({ ...good, signals: [] }, 's', false)).toMatch(/signal/);
  });
  it('shows where objects go', () => {
    const p = examplePath({ ...good, signals: ['logs'] }, new Date(Date.UTC(2026, 11, 2, 21)));
    expect(p).toBe('acme-telemetry/nochaos/prod/logs/env=production/year=2026/month=12/day=02/hour=21/<time>-<writer>-000001.jsonl.gz');
  });
  it('reads the saved destination', () => {
    expect(fromView({ destination: null })).toEqual(EMPTY_DESTINATION);
    const f = fromView({ destination: { ...good, signals: ['spans', 'logs'], updated_at: 'x' } });
    expect(f.signals).toEqual(['logs', 'spans']);
    expect(f).not.toHaveProperty('updated_at');
  });
  it('formats sizes', () => {
    expect(bytes(0)).toBe('0 B');
    expect(bytes(1536)).toBe('1.5 KB');
    expect(bytes(50 * 1024 * 1024)).toBe('50 MB');
  });
});
