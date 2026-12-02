import { describe, expect, it } from 'vitest';
import {
  dashboardVars, formatUnit, interpolate, labelValuesQuery, legend, levelOf, logFields, logsInEnv, logsListQuery, logsSeries, logsStatsRange,
  mergeTable, panelsInOrder, promSeries, rangeSeconds, sampleValue, sourceKind, stepSeconds, toggleLevel, activeLevels,
} from './explore.js';

describe('explore', () => {
  it('turns ranges into seconds and steps', () => {
    expect(rangeSeconds('15m')).toBe(900);
    expect(rangeSeconds('24h')).toBe(86400);
    expect(rangeSeconds('7d')).toBe(604800);
    expect(rangeSeconds('x')).toBe(3600);
    expect(stepSeconds('1h')).toBe(60);
    expect(stepSeconds('7d')).toBe(2016);
  });

  it('interpolates Grafana variables', () => {
    const vars = { service: ['$__all'], env: ['prod', 'qa.1'] };
    const q = 'sum(rate(x{s=~"$service",e=~"$env"}[$__interval])) / ($__interval_ms / 1000) [$__range] $__range_s';
    expect(interpolate(q, vars, { stepS: 60, rangeS: 3600 })).toBe('sum(rate(x{s=~".*",e=~"prod|qa\\.1"}[60s])) / (60000 / 1000) [3600s] 3600');
    expect(interpolate('service.name:~"^(${service:regex})$"', { service: ['cart'] })).toBe('service.name:~"^(cart)$"');
    expect(interpolate('[[env]] $unknown', { env: ['a'] })).toBe('a $unknown');
    expect(interpolate('rate(x[$__rate_interval])', {}, { stepS: 60 })).toBe('rate(x[240s])');
  });

  it('names series like Grafana legends', () => {
    expect(legend('{{service_name}} p95', { service_name: 'cart' })).toBe('cart p95');
    expect(legend('', { __name__: 'up', job: 'a' })).toBe('a');
    expect(legend('', { a: '1', b: '2' })).toBe('a=1, b=2');
    expect(legend('', { __name__: 'up' })).toBe('up');
    const s = promSeries([{ metric: { service_name: 'cart' }, values: [[1, '2'], [2, 'NaN']] }, { metric: {}, values: [] }], '{{service_name}}');
    expect(s).toEqual([{ name: 'cart', points: [[1, 2]] }]);
    expect(sampleValue({ value: [1, '3.5'] })).toBe(3.5);
    expect(sampleValue({ values: [[1, '1'], [2, '4']] })).toBe(4);
    expect(sampleValue({})).toBeNull();
  });

  it('runs LogsQL stats over time', () => {
    expect(logsStatsRange('* | stats by (severity_text) count() as logs', 60)).toBe('* | stats by (_time:60s, severity_text) count() as logs');
    expect(logsStatsRange('* | stats count() as logs', 300)).toBe('* | stats by (_time:300s) count() as logs');
    expect(logsStatsRange('* | stats by (_time:5m) count()', 60)).toBe('* | stats by (_time:5m) count()');
    const rows = [
      { _time: '2026-11-08T23:10:00Z', logs: '5', severity_text: 'INFO' },
      { _time: '2026-11-08T23:05:00Z', logs: '3', severity_text: 'INFO' },
      { _time: '2026-11-08T23:05:00Z', logs: '1', severity_text: 'ERROR' },
    ];
    expect(logsSeries(rows, '{{severity_text}}')).toEqual([
      { name: 'INFO', points: [[1794179100, 3], [1794179400, 5]] },
      { name: 'ERROR', points: [[1794179100, 1]] },
    ]);
    expect(logsSeries([])).toEqual([]);
  });

  it('merges instant results into a table', () => {
    const t = mergeTable([
      ['A', [{ metric: { service_name: 'cart', span_name: 'GET' }, value: [0, '2'] }]],
      ['B', [{ metric: { service_name: 'cart', span_name: 'GET' }, value: [0, '0.1'] }, { metric: { service_name: 'api', span_name: 'POST' }, value: [0, '0'] }]],
    ], { renameByName: { service_name: 'Service', 'Value #A': 'req/s' } });
    expect(t.columns.map((c) => c.name)).toEqual(['Service', 'span_name', 'req/s', 'Value #B']);
    expect(t.rows).toEqual([
      { service_name: 'cart', span_name: 'GET', 'Value #A': 2, 'Value #B': 0.1 },
      { service_name: 'api', span_name: 'POST', 'Value #B': 0 },
    ]);
  });

  it('reads log levels and toggles level chips', () => {
    expect(levelOf({ severity_text: 'ERROR' })).toBe('error');
    expect(levelOf({ level: 'warning' })).toBe('warn');
    expect(levelOf({ severity_number: '9' })).toBe('info');
    expect(levelOf({})).toBe('unknown');
    const on = toggleLevel('*', 'error');
    expect(on).toBe('severity_text:~"(?i)^(error|err|fatal|critical|crit|alert|emerg|panic)"');
    expect(toggleLevel(on, 'error')).toBe('*');
    const both = toggleLevel('service.name:="cart"', 'warn');
    expect(both).toBe('severity_text:~"(?i)^warn" AND (service.name:="cart")');
    expect(toggleLevel(both, 'warn')).toBe('service.name:="cart"');
  });

  it('combines level chips with OR (Warning + Error matches both)', () => {
    const warn = toggleLevel('service.name:="cart"', 'warn');
    const two = toggleLevel(warn, 'error');
    expect(two).toBe('severity_text:~"(?i)^(error|err|fatal|critical|crit|alert|emerg|panic|warn)" AND (service.name:="cart")');
    expect([...activeLevels(two)]).toEqual(['error', 'warn']);
    const re = new RegExp(two.match(/~"\(\?i\)(.*?)"/)[1], 'i');
    expect(['ERROR', 'WARN', 'warning'].every((t) => re.test(t))).toBe(true);
    expect(re.test('INFO')).toBe(false);
    expect(toggleLevel(two, 'error')).toBe(warn);
    expect(toggleLevel(toggleLevel(two, 'error'), 'warn')).toBe('service.name:="cart"');
    expect(activeLevels('service.name:="cart"').size).toBe(0);
  });

  it('builds the log list query', () => {
    expect(logsInEnv('error', 'prod')).toBe('deployment.environment.name:="prod" AND (error)');
    expect(logsInEnv('*', '')).toBe('*');
    expect(logsListQuery('error')).toBe('error | sort by (_time desc)');
    expect(logsListQuery('* | stats count()')).toBe('* | stats count()');
    expect(logFields({ _msg: 'm', _time: 't', a: '1', b: '' })).toEqual([['a', '1']]);
  });

  it('formats Grafana units', () => {
    expect(formatUnit('reqps', 12.345)).toBe('12.3 req/s');
    expect(formatUnit('reqps', 12.345, true)).toBe('12.3');
    expect(formatUnit('percent', 3)).toBe('3.0%');
    expect(formatUnit('percentunit', 0.05)).toBe('5.0%');
    expect(formatUnit('ms', 1500)).toBe('1.50 s');
    expect(formatUnit('bytes', 2048)).toBe('2.0 KB');
    expect(formatUnit('short', 1500)).toBe('1.5k');
    expect(formatUnit('ms', null)).toBe('—');
  });

  it('reads dashboards', () => {
    const d = {
      panels: [{ id: 2, gridPos: { y: 0, x: 8 } }, { id: 1, gridPos: { y: 0, x: 0 } }, { type: 'row', gridPos: { y: 5 }, panels: [{ id: 3, gridPos: { y: 6, x: 0 } }] }],
      templating: { list: [{ name: 'service', current: { value: ['$__all'] } }, { name: 'env', current: { value: 'prod' } }, { name: 'x' }] },
    };
    expect(panelsInOrder(d).map((p) => p.id)).toEqual([1, 2, 3]);
    expect(dashboardVars(d, { service: 'cart,api' })).toEqual({ service: ['cart', 'api'], env: ['prod'], x: ['$__all'] });
    expect(sourceKind({ datasource: { type: 'prometheus' } })).toBe('metrics');
    expect(sourceKind({ datasource: { type: 'victoriametrics-logs-datasource' } })).toBe('logs');
    expect(sourceKind({})).toBe('other');
    expect(labelValuesQuery({ query: 'label_values(oop_red_calls_total, service_name)' })).toEqual({ label: 'service_name', match: 'oop_red_calls_total' });
    expect(labelValuesQuery('label_values(job)')).toEqual({ label: 'job', match: '' });
    expect(labelValuesQuery('query_result(x)')).toBeNull();
  });
});

describe('several environments', () => {
  it('reads a comma list and filters logs by all of them', async () => {
    const { envList, logsInEnv } = await import('./explore.js');
    expect(envList('production,staging, production')).toEqual(['production', 'staging']);
    expect(envList('a"b,ok')).toEqual(['ok']); // never a quote into LogsQL
    expect(logsInEnv('error', 'production')).toBe('deployment.environment.name:="production" AND (error)');
    expect(logsInEnv('*', 'production,staging')).toBe('deployment.environment.name:in("production","staging")');
    expect(logsInEnv('', '')).toBe('*');
  });
});
