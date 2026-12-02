import { CircleCheck, RefreshCw, Waveform } from '../components/icons.jsx';
import { useState } from 'react';
import { api } from '../api.js';
import { EnvPicker } from '../components/pickers.jsx';
import { Page } from '../components/Shell.jsx';
import TimeChart from '../components/TimeChart.jsx';
import { Banner, Card, Empty, ErrorText, Loading, ModuleLink, PageHeader, Segmented } from '../components/ui.jsx';
import { useFilters, useLinkWithFilters } from '../lib/context.jsx';
import { formatUnit } from '../lib/explore.js';
import { anomalySeries, anomalyText } from '../lib/gaps.js';
import { useAsync } from '../lib/hooks.js';
import { usePref } from '../lib/prefs.js';

/**
 * Anomalies (module anomalies): every service's throughput, error rate and
 * p95 latency, the last 15 minutes against the last 24 hours, flagged
 * without any rule (Watchdog, Davis, baselines).
 */
export default function Anomalies() {
  const { env } = useFilters();
  const link = useLinkWithFilters();
  const [sensitivity, setSensitivity] = usePref('oop-ui:anomaly-sensitivity', 'medium');
  const [all, setAll] = useState(false);
  const res = useAsync(() => api.anomalies({ env, sensitivity, all: all ? '1' : undefined }), [env, sensitivity, all]);
  const d = res.data;
  const rows = d?.anomalies || [];
  const flagged = rows.filter((r) => r.verdict.anomalous);
  return (
    <Page crumbs={[['Anomalies']]} actions={<>
      <EnvPicker />
      <button className="btn icon" title="Check again" onClick={res.reload}><RefreshCw /></button>
    </>}>
      <PageHeader title="Anomalies"
        subtitle="Every service is watched without rules: throughput, error rate and latency p95 of the last 15 minutes against a robust baseline of the last 24 hours (median and deviation, so old spikes do not widen it), and its telemetry volume (spans of every kind and log records): a service that stopped sending, or sends 5 times its usual volume. Sensitivity sets how far from usual a RED value must be." />
      <div className="row" style={{ gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        <Segmented value={sensitivity} onChange={setSensitivity} options={[['low', 'Fewer'], ['medium', 'Balanced'], ['high', 'More']]} />
        <Segmented value={all ? 'all' : 'flagged'} onChange={(v) => setAll(v === 'all')} options={[['flagged', 'Anomalies'], ['all', 'Every signal']]} />
        {d && <span className="subtle small">{d.services} services, {d.signals} signals checked, {flagged.length} anomalous{d.learning ? `, ${d.learning} still learning (under an hour of data)` : ''}</span>}
      </div>
      <ErrorText error={res.error} />
      {d?.volume_error && <Banner kind="warn">Telemetry volume was not checked: {d.volume_error}. Services that stopped sending cannot be told apart from a store that did not answer, so none is reported as stopped.</Banner>}
      {res.loading && !d ? <Loading rows={6} /> : rows.length === 0 ? (
        <Empty icon={d?.signals ? CircleCheck : Waveform} title={d?.signals ? 'Nothing unusual right now' : d?.learning ? 'Still learning what is usual' : 'No service data yet'}>
          {d?.signals ? 'Every signal is inside its usual band.' : 'Anomalies need at least an hour of traces from a service to learn what is usual for it.'}
        </Empty>
      ) : rows.map((r) => {
        const v = r.verdict;
        const fmt = (x) => formatUnit(r.unit, x);
        if (r.signal === 'telemetry') return <VolumeCard key={`${r.service}-telemetry`} r={r} link={link} />;
        return (
          <Card key={`${r.service}-${r.signal}`} style={{ marginBottom: 12 }}
            title={<span className="row" style={{ gap: 8 }}>
              <ModuleLink className="strong" to={link(`/services/${encodeURIComponent(r.service)}`)}>{r.service}</ModuleLink>
              <span className="subtle">{r.label}</span>
              {v.anomalous && <span className={`badge ${v.direction === 'up' ? 'error' : 'warn'}`}>{v.direction === 'up' ? 'above usual' : 'below usual'}</span>}
            </span>}>
            <div className="an-row">
              <div>
                <div className="an-score">{fmt(v.current)}</div>
                <div className="small">{anomalyText(v)}</div>
                <div className="subtle small">usual {fmt(v.baseline)}, band {fmt(Math.max(0, v.low))} to {fmt(v.high)}</div>
                <div className="subtle small">score {v.score.toFixed(1)} over {v.baseline_points} points</div>
              </div>
              <TimeChart series={anomalySeries(r)} height={130} fill={false} format={fmt} axisFormat={(x) => formatUnit(r.unit, x, true)} step={300} />
            </div>
          </Card>
        );
      })}
    </Page>
  );
}

/** Telemetry volume finding: a service that went silent, or a flood. */
function VolumeCard({ r, link }) {
  const v = r.verdict;
  const rate = (x) => `${x === 0 ? 0 : x >= 100 ? Math.round(x).toLocaleString() : x.toFixed(1)}/min`;
  const stopped = r.kind === 'stopped';
  return (
    <Card style={{ marginBottom: 12 }} className={stopped ? 'an-stopped' : r.kind === 'spike' ? 'an-spike' : ''}
      title={<span className="row" style={{ gap: 8 }}>
        <ModuleLink className="strong" to={link(`/services/${encodeURIComponent(r.service)}`)}>{r.service}</ModuleLink>
        <span className="subtle">Telemetry volume</span>
        {stopped && <span className="badge error">stopped sending</span>}
        {r.kind === 'spike' && <span className="badge warn">volume spike</span>}
      </span>}>
      <div className="an-row">
        <div>
          <div className="an-score">{rate(v.current)}</div>
          <div className="small">{stopped
            ? `Nothing in the last 15 minutes; it sent ${rate(v.baseline)} in the hour before.`
            : r.kind === 'spike' ? `${v.score.toFixed(1)}x its usual volume (${rate(v.baseline)} on average since it started sending today).`
              : `Usual: ${rate(v.baseline)}.`}</div>
          <div className="subtle small">spans of every kind plus log records, per minute</div>
        </div>
        <div className="an-actions">
          <ModuleLink className="btn sm" to={link(`/logs?q=${encodeURIComponent(`service.name:="${r.service}"`)}`)}>Logs</ModuleLink>
          <ModuleLink className="btn sm" to={link(`/traces?service=${encodeURIComponent(r.service)}`)}>Traces</ModuleLink>
        </div>
      </div>
    </Card>
  );
}
