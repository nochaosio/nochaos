// Logs > Log explorer: VictoriaLogs via Grafana embutido (LogsQL).
import { CFG, ingest, until } from '../../../../lib/oop.mjs';
import { Feature } from '../../lib/qa.mjs';
import { sendLogs } from '../_data.mjs';

const svc = `qa-logs-${CFG.runId}`;
const SPEC = {
  title: 'Logs > Log explorer',
  objetivo: 'Verify that the log lines sent are found in the explorer with exact counts by severity, attribute filter, trace_id correlation and text search, and that the embedded explorer opens with the query.',
  pre: ['Account `e2e-tests` with a session', 'Key in environment `qa-feat`'],
  passos: ['Send 50 OTLP lines (30 INFO login, 15 ERROR payment of which 5 carry a trace_id, 5 WARN cache)', 'Send an empty payload and an invalid payload', 'Query with LogsQL (Grafana proxy): total, by severity, `http.route`, `trace_id`, text', 'Open `/logs?q=service.name:="<svc>"` and crop the explorer'],
  entrada: '- `service.name=qa-logs-<RUN>`, `service.version=1.4.2`, `host.name=qa-logs-host-1`\n- 30 x `user 10NN logged in from 10.1.x.y` (INFO, http.route=/login)\n- 15 x `payment 500NN failed: timeout after NNN ms` (ERROR, http.route=/checkout; 5 with the same trace_id)\n- 5 x `cache miss for key product:70N` (WARN)\n- `{"resourceLogs":[]}` and `not json at all`',
  esperado: ['50 lines', 'INFO 30, ERROR 15, WARN 5', '`http.route:="/checkout"` = 15', '`trace_id` = 5', '"timeout after" = 15', 'Resource attributes preserved', 'empty payload 200, invalid 400', 'Embedded explorer shows the lines'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn(); const key = await f.key();
  const { traceId } = await sendLogs(f, c, key, svc);
  f.check('empty payload accepted (200)', (await ingest(c, key, 'logs', '{"resourceLogs":[]}')).status === 200);
  const g = await ingest(c, key, 'logs', 'not json at all');
  f.check('invalid payload rejected (400)', g.status === 400, `HTTP ${g.status}`);
  const sel = `_time:15m service.name:="${svc}"`;
  const all = await until(async () => { const rows = await c.logsql(sel); return { done: rows.length >= 50, rows }; }, { timeout: 180000 });
  f.check('50 lines found', all.rows?.length === 50, `${all.rows?.length} of 50`);
  const by = Object.fromEntries((await c.logsql(`${sel} | stats by (severity_text) count() n`)).map((r) => [r.severity_text, Number(r.n)]));
  f.check('by severity INFO 30 / ERROR 15 / WARN 5', by.INFO === 30 && by.ERROR === 15 && by.WARN === 5, JSON.stringify(by));
  f.check('filter http.route=/checkout = 15', (await c.logsql(`${sel} http.route:="/checkout"`)).length === 15);
  f.check('trace_id correlation = 5', (await c.logsql(`${sel} trace_id:="${traceId}"`)).length === 5);
  f.check('text "timeout after" = 15', (await c.logsql(`${sel} "timeout after"`)).length === 15);
  const row = all.rows?.[0] || {};
  f.check('resource attributes preserved', row['service.version'] === '1.4.2' && row['host.name'] === 'qa-logs-host-1', `${row['service.version']} ${row['host.name']}`);
  await f.screen(`/logs?q=${encodeURIComponent(`service.name:="${svc}"`)}&range=15m`, { label: 'Log explorer', expect: ['timeout after'], frames: true, dataTimeout: 45000,
    crops: [{ name: 'logs-explorer', selector: '#main iframe', maxHeight: 700, caption: 'Explorer (Grafana/VictoriaLogs) with the service lines' }] });
});
