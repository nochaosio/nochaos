import { useSearchParams, Link } from 'react-router-dom';
import { api } from '../api.js';
import { Bot, CircleAlert, Clock, Coins, Eye, RefreshCw, Sparkles, Wallet, Workflow, X, Zap } from '../components/icons.jsx';
import { EnvPicker, TimePicker } from '../components/pickers.jsx';
import { Page } from '../components/Shell.jsx';
import TimeChart from '../components/TimeChart.jsx';
import { Banner, Card, CodeBlock, Empty, ErrorText, Kpi, Loading, Meter, ModuleLink, PageHeader, rowAction } from '../components/ui.jsx';
import { count, ms, pct } from '../format.js';
import { useFilters, useLinkWithFilters, useMe } from '../lib/context.jsx';
import { usePoll } from '../lib/hooks.js';
import { budgetState, cacheRatio, errorRate, providerLabel, splitAttribution, usd, withShare } from '../lib/llm.js';

/** Setup snippet with the account's own ingest endpoint (never a hard-coded host). */
const setup = (endpoint) => `# Any OpenTelemetry GenAI instrumentation works. Two common ones:

# Python: the Claude SDK traces its own calls
pip install "anthropic[otel]" opentelemetry-exporter-otlp
# Node: OpenLLMetry covers OpenAI, Anthropic, Bedrock, Vertex AI, LangChain...
npm install @traceloop/node-server-sdk

# Then point the exporter at nochaos, like any other trace:
export OTEL_SERVICE_NAME=support-agent
export OTEL_EXPORTER_OTLP_ENDPOINT=${endpoint}
export OTEL_EXPORTER_OTLP_HEADERS="Authorization=Bearer%20oop_..."
# Optional: who pays. Set it per request as a span attribute (app.team).`;

function Share({ value }) {
  return (
    <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
      <div className="meter" style={{ width: 70 }}><i style={{ width: `${Math.round(value * 100)}%` }} /></div>
      <span className="num subtle small" style={{ width: 38, textAlign: 'right' }}>{pct(value)}</span>
    </div>
  );
}

/** A breakdown table: models, services, operations or teams. */
function Breakdown({ rows, label, onPick, provider = false, latency = false, unpricedHint }) {
  if (!rows?.length) return <Empty title="Nothing in this range" />;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th className="first">{label}</th>
            {provider && <th>Provider</th>}
            <th className="right">Calls</th>
            <th className="right">Errors</th>
            <th className="right">Input tokens</th>
            <th className="right">Output tokens</th>
            <th className="right">Cached</th>
            {latency && <th className="right">p50</th>}
            {latency && <th className="right">p95</th>}
            <th className="right">Cost</th>
            <th className="right last" style={{ width: 130 }}>Share</th>
          </tr>
        </thead>
        <tbody>
          {withShare(rows).map((g) => {
            const er = errorRate(g);
            return (
              <tr key={g.key} {...(onPick ? rowAction(() => onPick(g.key)) : {})}>
                <td className="first"><span className="strong mono ellipsis" style={{ maxWidth: 280, display: 'inline-block' }} title={g.key}>{g.key}</span></td>
                {provider && <td>{providerLabel(g.provider)}</td>}
                <td className="right num">{count(g.calls)}</td>
                <td className="right num">{er == null ? '—' : <span className={er >= 0.05 ? 'badge error' : er > 0 ? 'badge warn' : ''}>{pct(er)}</span>}</td>
                <td className="right num">{count(g.tokens.input)}</td>
                <td className="right num">{count(g.tokens.output)}</td>
                <td className="right num">{cacheRatio(g.tokens) == null ? '—' : pct(cacheRatio(g.tokens))}</td>
                {latency && <td className="right num">{ms(g.p50_ms)}</td>}
                {latency && <td className="right num">{ms(g.p95_ms)}</td>}
                <td className="right num strong">
                  {g.unpriced_calls > 0 && g.unpriced_calls >= g.calls
                    ? <span className="subtle" title={unpricedHint}>no price</span>
                    : usd(g.cost_usd)}
                </td>
                <td className="right last"><Share value={g.share} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** AI observability: what LLM and agent calls cost and how they behave. */
/** Carries the service and model filters along, so the runs page counts the same runs as the button. */
export function withLlmFilters(path, { service, model }) {
  const [base, qs = ''] = path.split('?');
  const q = new URLSearchParams(qs);
  if (service) q.set('service', service);
  if (model) q.set('model', model);
  const s = q.toString();
  return s ? `${base}?${s}` : base;
}

/** "Filtered by" chips; clicking one removes that filter. */
export function FilterChips({ service, model, onClear }) {
  if (!service && !model) return null;
  return (
    <div className="row" style={{ gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
      <span className="subtle small">Filtered by</span>
      {service && <button className="tag" onClick={() => onClear('service')} title="Remove the filter">service: {service} <X size={12} /></button>}
      {model && <button className="tag" onClick={() => onClear('model')} title="Remove the filter">model: {model} <X size={12} /></button>}
    </div>
  );
}

export default function LlmOverview() {
  const { range, env } = useFilters();
  const { me } = useMe();
  const link = useLinkWithFilters();
  const [params, setParams] = useSearchParams();
  const service = params.get('service') || '';
  const model = params.get('model') || '';
  const q = { range, env, service, model };
  const data = usePoll(() => api.llmOverview(q), 60000, [range, env, service, model]);
  const timeline = usePoll(() => api.llmTimeline(q), 60000, [range, env, service, model]);

  const pick = (k, v) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
  };
  const reload = () => { data.reload(); timeline.reload(); };

  const ov = data.data?.overview;
  const t = ov?.totals;
  const budget = budgetState(data.data?.budget);
  const attr = splitAttribution(data.data?.attribution);
  const empty = ov && t.calls === 0 && t.agent_runs === 0 && t.tool_calls === 0;
  const tl = timeline.data;
  const unpricedHint = 'This model is not in the price catalog: add its price on the Prices and budget page.';

  return (
    <Page crumbs={[['AI'], ['LLM overview']]} actions={<><EnvPicker /><TimePicker /><button className="btn icon" title="Refresh" onClick={reload}><RefreshCw /></button></>}>
      <PageHeader title="LLM overview"
        subtitle={<><p>What your LLM and agent calls cost, how many tokens they use, how fast and how reliable they are, by model, service and team. Read from the GenAI spans your services already send: no proxy in front of your providers, no extra SDK.</p><p>Costs use list prices{data.data?.prices_as_of ? ` as of ${data.data.prices_as_of}` : ''} unless you set your own. Input tokens include cached ones; cache reads and writes are priced at the cache rates. Errors are spans with an error status (rate limits, timeouts, refusals reported as errors).</p></>}
        badge={<span className="tag">beta</span>} />
      <ErrorText error={data.error || timeline.error} />
      <FilterChips service={service} model={model} onClear={(k) => pick(k, '')} />

      {data.loading && !data.data ? <Loading rows={8} /> : empty ? (
        <Card>
          <Empty icon={Bot} title="No LLM calls in this range">
            <p>Send the traces of the services that call models and they show up here, priced. Any instrumentation that follows the OpenTelemetry GenAI conventions works: the Claude and OpenAI SDKs, OpenLLMetry, OpenInference, LangChain and LlamaIndex integrations.</p>
          </Empty>
          <CodeBlock>{setup(me?.ingest_url || 'https://<your ingest endpoint>')}</CodeBlock>
        </Card>
      ) : ov && (
        <div className="stack">
          <div className="grid g4">
            <Kpi icon={Coins} label="Spend in the range" value={usd(t.cost_usd)} unit={t.calls > t.unpriced_calls ? `${usd(t.cost_per_call)} per call` : undefined} />
            <Kpi icon={Zap} label="Model calls" value={count(t.calls)} unit={`${pct(t.error_rate)} errors`} />
            <Kpi icon={Sparkles} label="Tokens" value={count(t.tokens.input + t.tokens.output)} unit={`${pct(t.cache_ratio)} of input cached`} />
            <Kpi icon={Clock} label="Latency p95" value={ms(t.p95_ms)} unit={`p50 ${ms(t.p50_ms)}`} />
          </div>

          {budget && (
            <Card title="Budget this month" hint={`since ${new Date(data.data.budget.since).toLocaleDateString(undefined, { month: 'long', day: 'numeric', timeZone: 'UTC' })}, UTC`}
              actions={<Link className="btn sm" to="/llm-prices"><Wallet />Change</Link>}>
              <div className="stack-sm">
                <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <span><span className="strong" style={{ fontSize: 20 }}>{usd(data.data.budget.spent_usd)}</span> <span className="subtle">of {usd(data.data.budget.monthly_usd)}</span></span>
                  <span className={`badge ${budget.kind}`}>{budget.text}</span>
                </div>
                <Meter value={data.data.budget.spent_usd} max={data.data.budget.monthly_usd} />
                {data.data.budget.error && <span className="subtle small">{data.data.budget.error}</span>}
              </div>
            </Card>
          )}

          {ov.unpriced_models.length > 0 && (
            <Banner kind="info" action={<Link className="btn sm" to="/llm-prices">Add prices</Link>}>
              {ov.unpriced_models.length === 1 ? 'One model has' : `${ov.unpriced_models.length} models have`} no price in the catalog, so their calls count but cost nothing here: <span className="mono small">{ov.unpriced_models.slice(0, 5).join(', ')}</span>{ov.unpriced_models.length > 5 ? ' and more' : ''}.
            </Banner>
          )}
          {ov.content_capture.length > 0 && (
            <Banner kind="warn" action={<Link className="btn sm" to="/privacy">Data privacy</Link>}>
              <Eye size={14} style={{ verticalAlign: -2 }} /> {ov.content_capture.map((c) => c.service).join(', ')} {ov.content_capture.length === 1 ? 'records' : 'record'} prompts and completions in spans ({count(ov.content_capture.reduce((n, c) => n + c.spans, 0))} spans in the range). If they can hold personal or confidential data, mask them with a privacy rule or turn content capture off in the instrumentation.
            </Banner>
          )}

          <div className="grid g2" style={{ alignItems: 'start' }}>
            <Card title="Cost" hint="per model">
              {tl ? <TimeChart series={tl.cost} step={tl.step_s} stacked format={(v) => usd(v)} height={220} /> : <Loading rows={5} />}
            </Card>
            <Card title="Model calls" hint="and errors">
              {tl ? <TimeChart series={tl.calls.map((s, i) => ({ ...s, color: i === 1 ? '--error' : '--c1' }))} step={tl.step_s} format={(v) => count(v)} height={220} /> : <Loading rows={5} />}
            </Card>
          </div>

          {ov.advice.length > 0 && (
            <Card title="Ways to spend less" hint="estimates from the traffic in the range, projected over 30 days">
              <div className="stack-sm">
                {ov.advice.map((a) => (
                  <div key={`${a.kind}-${a.service}-${a.operation}-${a.model}`} className="row" style={{ gap: 14, alignItems: 'flex-start', padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
                    <span className={`badge ${a.kind === 'downgrade' ? 'info' : 'ok'}`} style={{ minWidth: 92, justifyContent: 'center' }}>{a.kind === 'downgrade' ? 'smaller model' : 'prompt cache'}</span>
                    <div className="grow stack-sm" style={{ gap: 4 }}>
                      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                        <span className="strong">{a.service}</span><span className="subtle">{a.operation}</span>
                        <span className="mono small">{a.model}</span>
                        {a.suggested && <><span className="subtle">to</span><span className="mono small strong">{a.suggested}</span></>}
                      </div>
                      <span className="small subtle">{a.reason}</span>
                    </div>
                    <div style={{ textAlign: 'right', minWidth: 120 }}>
                      <div className="strong" style={{ color: 'var(--ok)' }}>{usd(a.savings_usd_30d)}</div>
                      <div className="subtle small">per 30 days</div>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}

          <Card tight title="Models" hint="click a model to filter">
            <Breakdown rows={ov.models} label="Model" provider latency onPick={(k) => pick('model', k)} unpricedHint={unpricedHint} />
          </Card>
          <div className="grid g2" style={{ alignItems: 'start' }}>
            <Card tight title="Services" hint="click a service to filter">
              <Breakdown rows={ov.services} label="Service" onPick={(k) => pick('service', k)} unpricedHint={unpricedHint} />
            </Card>
            <Card tight title={attr.key ? `By ${attr.key}` : 'Chargeback'} hint={attr.key ? `${attr.scope} attribute` : undefined}>
              {attr.key ? <Breakdown rows={ov.attribution} label={attr.key} unpricedHint={unpricedHint} /> : (
                <Empty icon={Wallet} title="Charge costs back to teams"
                  action={<Link className="btn" to="/llm-prices">Pick the attribute</Link>}>
                  Pick the span or resource attribute that says who a call is for (a team, a product, a customer) and costs split by it here.
                </Empty>
              )}
            </Card>
          </div>
          <Card tight title="Operations" hint="model calls, tool executions and agent runs">
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th className="first">Operation</th><th className="right">Spans</th><th className="right">Errors</th><th className="right">Average duration</th><th className="right last">Cost</th></tr></thead>
                <tbody>
                  {ov.operations.map((o) => (
                    <tr key={o.key}>
                      <td className="first mono">{o.key}</td>
                      <td className="right num">{count(o.calls)}</td>
                      <td className="right num">{errorRate(o) == null ? '—' : pct(errorRate(o))}</td>
                      <td className="right num">{ms(o.avg_ms)}</td>
                      <td className="right num last">{o.key === 'execute_tool' || o.key === 'invoke_agent' || o.key === 'create_agent' ? '—' : usd(o.cost_usd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
            <Link className="btn" to={withLlmFilters(link('/llm-runs'), { service, model })}><Workflow />Agent runs{t.agent_runs > 0 ? `: ${count(t.agent_runs)} in the range` : ''}</Link>
            <ModuleLink className="btn" to="/alerts/new"><CircleAlert />Alert on spend</ModuleLink>
          </div>
        </div>
      )}
    </Page>
  );
}
