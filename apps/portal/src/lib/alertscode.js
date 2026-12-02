// Alert rules as code (Alerts page import, New alert in YAML): the template
// and the check that a document only holds alert rules.

/** A new rule as YAML, ready to edit: the fields the API validates. */
export const ALERT_TEMPLATE = `apiVersion: nochaos.io/v1
kind: AlertRule
metadata:
  name: checkout-latency-p95        # stable id: same name updates the rule
spec:
  name: Checkout p95 above 800 ms
  kind: apm                         # apm, metrics, logs, events, slo, probe
  config:
    service: checkout
    metric: latency_p95             # error_rate, latency_p95, rps, apdex
  op: '>'
  threshold: 800                    # ms for latency, 0.05 = 5 % for error_rate
  window_s: 300                     # evaluated over the last 5 minutes
  for_s: 120                        # must hold 2 minutes before firing
  severity: warning                 # critical, warning, info
  enabled: true
  notify_on: [firing]               # firing, nodata, error
`;

/** An error message when a plan touches anything but alert rules, else ''. */
export function alertsOnly(plan) {
  const items = plan?.items || [];
  if (items.length === 0) return 'The document has no alert rule.';
  const other = [...new Set(items.filter((a) => a.kind !== 'AlertRule').map((a) => a.kind))];
  if (other.length) return `Only alert rules are imported here; the document also has ${other.join(', ')}. Use Settings, Configuration as code for other kinds.`;
  if (items.some((a) => a.action === 'delete')) return 'An import never deletes rules.';
  return '';
}
