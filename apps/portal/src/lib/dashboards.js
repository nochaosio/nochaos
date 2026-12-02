// Links into the tenant's Grafana dashboards (provisioned from
// infra/charts/tenant-stack/files/*.json), proxied by the BFF under /grafana.

const RANGES = new Set(['15m', '1h', '6h', '24h', '3d', '7d', '15d', '30d']);

/**
 * The "RED by service" dashboard (uid oop-red) scoped to one service and
 * environment: RED metrics and the service's logs on the same board.
 */
export function serviceDashboard({ service, env = '', range = '1h' }) {
  const q = new URLSearchParams({
    orgId: '1',
    from: `now-${RANGES.has(range) ? range : '1h'}`,
    to: 'now',
    'var-service': service || '$__all',
    refresh: '30s',
  });
  // Grafana takes a multi-value variable as the same parameter repeated.
  const envs = String(env || '').split(',').filter(Boolean);
  if (envs.length) for (const e of envs) q.append('var-env', e);
  else q.set('var-env', '$__all');
  return `/grafana/d/oop-red/?${q}`;
}
