import { Boxes, Cpu, HardDrive, MemoryStick, RefreshCw, Search, Server, Ship } from '../components/icons.jsx';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { EnvPicker, TimePicker } from '../components/pickers.jsx';
import { Page } from '../components/Shell.jsx';
import TimeChart from '../components/TimeChart.jsx';
import { Card, Empty, ErrorText, Kpi, Loading, PageHeader, rowAction, Segmented } from '../components/ui.jsx';
import { ago, bytes, count, pct } from '../format.js';
import { useFilters, useLinkWithFilters } from '../lib/context.jsx';
import { useParamState, usePoll } from '../lib/hooks.js';
import { bytesRate, cores, hostStatus, level, matches, PHASE_KIND } from '../lib/infra.js';

const COLOR = { ok: 'var(--ok)', warn: 'var(--warn)', error: 'var(--error)' };

/** Utilization cell: percentage plus a small bar colored by level. */
function Util({ v }) {
  const l = level(v);
  return (
    <span className="util-cell">
      <span className="num" style={{ color: l === 'ok' ? undefined : COLOR[l], fontWeight: l === 'ok' ? 400 : 600 }}>{pct(v)}</span>
      <span className="minibar"><i style={{ width: `${Math.min(100, (v || 0) * 100)}%`, background: COLOR[l] }} /></span>
    </span>
  );
}

/** Column widths in px (null = takes the rest), so headers and values line up row after row. */
const Cols = ({ w }) => <colgroup>{w.map((x, i) => <col key={i} style={x ? { width: x } : undefined} />)}</colgroup>;

/** A filter that matches nothing says so instead of leaving a bare header. */
const NoMatch = ({ what }) => <Empty icon={Search} title={`No ${what} matches the filter`}>Clear or change the filter to see them all.</Empty>;

const NoData = ({ kind }) => (
  <Empty icon={kind === 'k8s' ? Ship : Server} title={kind === 'k8s' ? 'No Kubernetes cluster reporting' : 'No hosts reporting'}
    action={<Link className="btn primary" to={`/setup?method=${kind === 'k8s' ? 'kubernetes' : 'hosts'}`}>Install the collector</Link>}>
    {kind === 'k8s'
      ? 'Deploy the OpenTelemetry Collector with the kubeletstats and k8s_cluster receivers: nodes, pods and workloads show up here.'
      : 'Run the OpenTelemetry Collector with the hostmetrics receiver on your servers: CPU, memory, disk and network show up here.'}
  </Empty>
);

export function Hosts() {
  const { range, env } = useFilters();
  const navigate = useNavigate();
  const link = useLinkWithFilters();
  const [q, setQ] = useState('');
  const { data, error, loading, reload } = usePoll(() => api.hosts(range, env), 30000, [range, env]);
  const rows = useMemo(() => (data || []).filter((h) => matches(q, h.host, h.os, h.environment)), [data, q]);
  const up = rows.filter((h) => h.up);
  const avg = (k) => (up.length ? up.reduce((a, h) => a + h[k], 0) / up.length : NaN);
  return (
    <Page crumbs={[['Infrastructure'], ['Hosts']]} actions={<><EnvPicker /><TimePicker /><button className="btn icon" title="Refresh" onClick={reload}><RefreshCw /></button></>}>
      <PageHeader title="Hosts" subtitle="Servers and VMs reporting through the OpenTelemetry Collector hostmetrics receiver." />
      <ErrorText error={error} />
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Kpi icon={Server} label="Hosts reporting" value={`${up.length} / ${rows.length}`} loading={!data} />
        <Kpi icon={Cpu} label="Average CPU" value={pct(avg('cpu'))} loading={!data} />
        <Kpi icon={MemoryStick} label="Average memory" value={pct(avg('memory'))} loading={!data} />
        <Kpi icon={HardDrive} label="Fullest disk" value={pct(Math.max(0, ...up.map((h) => h.disk)))} loading={!data} />
      </div>
      <Card tight title="Hosts" hint="not reporting and busiest first"
        actions={<div className="input-icon" style={{ width: 260 }}><Search /><input className="input" placeholder="Filter by host, OS or environment" value={q} onChange={(e) => setQ(e.target.value)} /></div>}>
        {loading && !data ? <Loading rows={6} /> : (data || []).length === 0 ? <NoData /> : (
          <div className="table-wrap">
            <table className="table cols" style={{ minWidth: 1180 }}>
              <Cols w={[null, 124, 150, 150, 150, 84, 104, 104, 112]} />
              <thead><tr><th className="first">Host</th><th>Status</th><th className="util">CPU</th><th className="util">Memory</th><th className="util">Disk</th><th className="right">Load 1m</th><th className="right">Net in</th><th className="right">Net out</th><th className="right last">Last seen</th></tr></thead>
              <tbody>
                {rows.map((h) => {
                  const [kind, label] = hostStatus(h);
                  return (
                    <tr key={h.host} {...rowAction(() => navigate(link(`/infrastructure/hosts/${encodeURIComponent(h.host)}`)))}>
                      <td className="first" title={h.host}><span className="row"><Server size={14} color="var(--text-3)" /><b style={{ fontWeight: 600 }}>{h.host}</b>{h.environment && <span className="tag">{h.environment}</span>}</span>
                        <div className="subtle small" style={{ paddingLeft: 22 }}>{h.os || 'unknown OS'}, {h.cpus || '?'} CPUs, {bytes(h.mem_total)}</div></td>
                      <td><span className={`badge ${kind}`}>{label}</span></td>
                      <td className="util"><Util v={h.cpu} /></td>
                      <td className="util"><Util v={h.memory} /></td>
                      <td className="util"><Util v={h.disk} /></td>
                      <td className="right num">{h.load1.toFixed(2)}</td>
                      <td className="right num">{bytesRate(h.net_rx)}</td>
                      <td className="right num">{bytesRate(h.net_tx)}</td>
                      <td className="right last muted">{h.last_seen ? ago(new Date(h.last_seen * 1000).toISOString()) : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {rows.length === 0 && <NoMatch what="host" />}
          </div>
        )}
      </Card>
    </Page>
  );
}

export function HostDetail() {
  const { host } = useParams();
  const { range, env } = useFilters();
  const { data: d, error, loading, reload } = usePoll(() => api.host(host, range, env), 30000, [host, range, env]);
  const pctFmt = (v) => pct(v);
  return (
    <Page crumbs={[['Infrastructure'], ['Hosts', '/infrastructure/hosts'], [host]]} actions={<><TimePicker /><button className="btn icon" title="Refresh" onClick={reload}><RefreshCw /></button></>}>
      <PageHeader title={host} subtitle="CPU, memory, load, network and disks from the hostmetrics receiver." />
      <ErrorText error={error} />
      {loading && !d ? <Loading rows={8} /> : d && (
        <div className="stack">
          <div className="grid g2">
            <Card title="CPU utilization" hint="by state"><TimeChart step={d.step_seconds} series={d.cpu_state} format={pctFmt} stacked height={200} /></Card>
            <Card title="Memory utilization"><TimeChart step={d.step_seconds} series={d.memory.map((s) => ({ ...s, name: 'used' }))} format={pctFmt} height={200} yMax={1} /></Card>
          </div>
          <div className="grid g2">
            <Card title="Load average"><TimeChart step={d.step_seconds} series={d.load} format={(v) => v.toFixed(2)} fill={false} height={200} /></Card>
            <Card title="Network" hint="bytes per second"><TimeChart step={d.step_seconds} series={d.network} format={bytesRate} height={200} /></Card>
          </div>
          <div className="grid g2" style={{ alignItems: 'start' }}>
            <Card title="Disk I/O" hint="bytes per second"><TimeChart step={d.step_seconds} series={d.disk_io} format={bytesRate} height={200} /></Card>
            <Card tight title="Filesystems">
              {d.filesystems.length === 0 ? <Empty icon={HardDrive} title="No filesystem metrics">In containers, mount the host root and set <code>root_path</code>.</Empty> : (
                <table className="table cols">
                  <Cols w={[null, 90, 96, 160]} />
                  <thead><tr><th className="first">Mount point</th><th>Type</th><th className="right">Size</th><th className="util last">Used</th></tr></thead>
                  <tbody>{d.filesystems.map((f) => (
                    <tr key={f.mountpoint}><td className="first mono small">{f.mountpoint}</td><td className="muted">{f.type}</td><td className="right num">{bytes(f.size)}</td><td className="util last"><Util v={f.utilization} /></td></tr>
                  ))}</tbody>
                </table>
              )}
            </Card>
          </div>
        </div>
      )}
    </Page>
  );
}

export function Kubernetes() {
  const { range, env } = useFilters();
  const [params, setParams] = useSearchParams();
  const cluster = params.get('cluster') || '';
  // Tab in the URL, so a shared link opens workloads too.
  const [tab, setTab] = useParamState('tab', 'pods', ['pods', 'workloads']);
  const [q, setQ] = useState('');
  const { data, error, loading, reload } = usePoll(() => api.kubernetes(range, env, cluster), 30000, [range, env, cluster]);
  const s = data?.summary;
  const running = s?.pods_by_phase?.Running || 0;
  const problems = Object.entries(s?.pods_by_phase || {}).filter(([p]) => p !== 'Running' && p !== 'Succeeded').reduce((a, [, n]) => a + n, 0);
  const pods = (data?.pods || []).filter((p) => matches(q, p.namespace, p.pod, p.node));
  const wl = (data?.workloads || []).filter((w) => matches(q, w.namespace, w.name, w.kind));
  return (
    <Page crumbs={[['Infrastructure'], ['Kubernetes']]} actions={<>
      {(data?.clusters || []).length > 0 && (
        <select className="input" style={{ width: 180 }} value={cluster} onChange={(e) => setParams((p) => {
          // Keep range and env: only the cluster changes.
          const next = new URLSearchParams(p);
          if (e.target.value) next.set('cluster', e.target.value); else next.delete('cluster');
          return next;
        }, { replace: true })}>
          <option value="">All clusters</option>
          {data.clusters.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      )}
      <EnvPicker /><TimePicker /><button className="btn icon" title="Refresh" onClick={reload}><RefreshCw /></button>
    </>}>
      <PageHeader title="Kubernetes" subtitle="Nodes, pods and workloads from the kubeletstats and k8s_cluster receivers." />
      <ErrorText error={error} />
      {loading && !data ? <Loading rows={8} /> : (data?.nodes || []).length === 0 && (data?.pods || []).length === 0 ? <Card><NoData kind="k8s" /></Card> : (
        <div className="stack">
          <div className="grid g4">
            <Kpi icon={Ship} label="Clusters" value={count(data.clusters.length)} />
            <Kpi icon={Server} label="Nodes ready" value={`${s.nodes_ready} / ${s.nodes}`} />
            <Kpi icon={Boxes} label="Pods running" value={count(running)} />
            <Kpi icon={Boxes} label="Pods with problems / restarts" value={<span style={{ color: problems ? 'var(--error)' : undefined }}>{problems} / {count(s.restarts)}</span>} />
          </div>
          <Card tight title="Nodes">
            <table className="table cols" style={{ minWidth: 820 }}>
              <Cols w={[null, 170, 124, 110, 160, 90]} />
              <thead><tr><th className="first">Node</th><th>Cluster</th><th>Status</th><th className="right">CPU</th><th className="util">Memory</th><th className="right last">Pods</th></tr></thead>
              <tbody>{data.nodes.map((n) => (
                <tr key={n.cluster + n.node}>
                  <td className="first"><span className="row"><Server size={14} color="var(--text-3)" /><b style={{ fontWeight: 600 }}>{n.node}</b></span></td>
                  <td><span className="tag">{n.cluster}</span></td>
                  <td><span className={`badge ${n.ready ? 'ok' : 'error'}`}>{n.ready ? 'Ready' : 'Not ready'}</span></td>
                  <td className="right num">{cores(n.cpu)}{n.cpu >= 1 ? ' cores' : ''}</td>
                  <td className="util">{n.mem_total ? <Util v={n.mem_used / n.mem_total} /> : bytes(n.mem_used)}</td>
                  <td className="right last num">{n.pods}</td>
                </tr>
              ))}</tbody>
            </table>
          </Card>
          <Card tight title={tab === 'pods' ? 'Pods' : 'Workloads'} hint={tab === 'pods' ? 'problems first, then restarts and CPU' : 'degraded first'}
            actions={<>
              <Segmented value={tab} onChange={setTab} options={[['pods', 'Pods'], ['workloads', 'Workloads']]} />
              <div className="input-icon" style={{ width: 240 }}><Search /><input className="input" placeholder="Filter by namespace or name" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            </>}>
            <div className="table-wrap">
              {tab === 'pods' ? (
                <table className="table cols" style={{ minWidth: 980 }}>
                  <Cols w={[null, 160, 180, 112, 90, 100, 96]} />
                  <thead><tr><th className="first">Pod</th><th>Namespace</th><th>Node</th><th>Phase</th><th className="right">CPU</th><th className="right">Memory</th><th className="right last">Restarts</th></tr></thead>
                  <tbody>{pods.map((p) => (
                    <tr key={p.cluster + p.namespace + p.pod}>
                      <td className="first mono small">{p.pod}</td>
                      <td><span className="tag">{p.namespace}</span></td>
                      <td className="muted small">{p.node || '—'}</td>
                      <td><span className={`badge ${PHASE_KIND[p.phase] ?? ''}`}>{p.phase}</span></td>
                      <td className="right num">{cores(p.cpu)}</td>
                      <td className="right num">{bytes(p.memory)}</td>
                      <td className="right last num" style={{ color: p.restarts > 0 ? 'var(--error)' : undefined, fontWeight: p.restarts > 0 ? 600 : 400 }}>{count(p.restarts)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              ) : (
                <table className="table cols" style={{ minWidth: 640 }}>
                  <Cols w={[null, 130, 160, 170]} />
                  <thead><tr><th className="first">Workload</th><th>Kind</th><th>Namespace</th><th className="right last">Available / desired</th></tr></thead>
                  <tbody>{wl.map((w) => {
                    const ok = w.available >= w.desired;
                    return (
                      <tr key={w.cluster + w.namespace + w.kind + w.name}>
                        <td className="first"><b style={{ fontWeight: 600 }}>{w.name}</b></td>
                        <td className="muted">{w.kind}</td>
                        <td><span className="tag">{w.namespace}</span></td>
                        <td className="right last"><span className={`badge ${ok ? 'ok' : 'error'}`}>{w.available} / {w.desired}</span></td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              )}
              {(tab === 'pods' ? pods : wl).length === 0 && (data?.pods?.length || data?.workloads?.length) ? <NoMatch what={tab === 'pods' ? 'pod' : 'workload'} /> : null}
            </div>
          </Card>
        </div>
      )}
    </Page>
  );
}
