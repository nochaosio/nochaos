// Data export settings (pages/DataExport.jsx): the form's shape, checks
// that mirror the API's (internal/dataexport/config.go) and the example
// path. Free of React so it is easy to test.

export const SIGNAL_LABELS = { logs: 'Logs', metrics: 'Metrics', spans: 'Spans', events: 'Events' };

export const EMPTY_DESTINATION = {
  enabled: true, endpoint: '', region: '', bucket: '', prefix: '', path_style: false, use_tls: true,
  signals: ['events', 'logs', 'metrics', 'spans'], access_key_id: '',
};

/** The editable fields of GET /api/data-export, or a new form. */
export function fromView(v) {
  const d = v?.destination;
  if (!d) return { ...EMPTY_DESTINATION };
  return {
    enabled: d.enabled, endpoint: d.endpoint, region: d.region, bucket: d.bucket, prefix: d.prefix,
    path_style: d.path_style, use_tls: d.use_tls, signals: [...(d.signals || [])].sort(), access_key_id: d.access_key_id,
  };
}

/** One-click defaults per provider; the user still types bucket and keys. */
export const PROVIDERS = [
  { name: 'AWS S3', fill: (f) => ({ endpoint: `s3.${f.region || 'us-east-1'}.amazonaws.com`, region: f.region || 'us-east-1', use_tls: true, path_style: false }) },
  { name: 'Cloudflare R2', fill: () => ({ endpoint: '<account-id>.r2.cloudflarestorage.com', region: 'auto', use_tls: true, path_style: true }) },
  { name: 'Backblaze B2', fill: () => ({ endpoint: 's3.us-west-004.backblazeb2.com', region: 'us-west-004', use_tls: true, path_style: false }) },
  { name: 'MinIO', fill: () => ({ endpoint: 'minio.internal:9000', region: 'us-east-1', use_tls: false, path_style: true }) },
];

const BUCKET = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const SEGMENT = /^[A-Za-z0-9!_.*'()=-]{1,128}$/;

/** The first problem of the form, or null. */
export function validate(f, secret, secretSet) {
  const ep = f.endpoint.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  if (!ep) return 'Endpoint is required.';
  if (/[/?#@\s\\]/.test(ep) || ep.includes('<')) return 'Endpoint must be host or host:port, without a path.';
  if (!BUCKET.test(f.bucket) || f.bucket.includes('..')) return 'Bucket name: 3 to 63 lowercase letters, digits, dots and hyphens.';
  const prefix = f.prefix.replace(/^\/+|\/+$/g, '');
  if (prefix && prefix.split('/').some((s) => s === '.' || s === '..' || !SEGMENT.test(s))) return 'Folder: letters, digits and !_.*\'()=- separated by /.';
  if (!f.access_key_id) return 'Access key ID is required.';
  if (!secret && !secretSet) return 'Secret access key is required.';
  if (f.signals.length === 0) return 'Choose at least one signal.';
  return null;
}

/** An example object path for the form, as the exporter writes it. */
export function examplePath(f, now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const prefix = f.prefix.replace(/^\/+|\/+$/g, '');
  const sig = f.signals[0] || 'logs';
  const d = `year=${now.getUTCFullYear()}/month=${p(now.getUTCMonth() + 1)}/day=${p(now.getUTCDate())}/hour=${p(now.getUTCHours())}`;
  return `${f.bucket || '<bucket>'}/${prefix ? `${prefix}/` : ''}${sig}/env=production/${d}/<time>-<writer>-000001.jsonl.gz`;
}

/** Bytes in a short human form. */
export function bytes(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i += 1; }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}
