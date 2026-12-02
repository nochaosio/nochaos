import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { FilterChips } from './LlmOverview.jsx';
import { Coins, Repeat, RefreshCw, TriangleAlert, Workflow } from '../components/icons.jsx';
import { EnvPicker, TimePicker } from '../components/pickers.jsx';
import { Page } from '../components/Shell.jsx';
import { Card, Empty, ErrorText, Kpi, Loading, PageHeader, rowAction, useModuleOn } from '../components/ui.jsx';
import { ago, count, ms } from '../format.js';
import { useFilters, useLinkWithFilters } from '../lib/context.jsx';
import { usePoll } from '../lib/hooks.js';
import { flagKind, usd } from '../lib/llm.js';

/** Agent runs: the most expensive and busiest traces with LLM calls, loops and runaways. */
export default function LlmRuns() {
  const { range, env } = useFilters();
  const link = useLinkWithFilters();
  const navigate = useNavigate();
  // A run opens its trace only while APM (the trace view) is on.
  const apm = useModuleOn('apm');
  const openTrace = (id) => (apm ? rowAction(() => navigate(`/traces/${id}`)) : {}); // module-checked
  const [params, setParams] = useSearchParams();
  const clear = (k) => { const next = new URLSearchParams(params); next.delete(k); setParams(next, { replace: true }); };
  const service = params.get('service') || '';
  const model = params.get('model') || '';
  const data = usePoll(() => api.llmRuns({ range, env, service, model }), 60000, [range, env, service, model]);
  const rep = data.data;
  const runs = rep?.runs || [];
  const top = runs.reduce((n, r) => n + r.cost_usd, 0);

  return (
    <Page crumbs={[['AI', '/llm'], ['Agent runs']]} actions={<><EnvPicker /><TimePicker /><button className="btn icon" title="Refresh" onClick={data.reload}><RefreshCw /></button></>}>
      <PageHeader title="Agent runs"
        subtitle={<><p>Every trace with LLM calls is a run: a chat turn, an agent working on a task, a batch job. These are the most expensive and the busiest in the range, with the tools agents call over and over (a loop) and the runs that make far more model calls than usual (a runaway).</p><p>The loop and runaway thresholds are on the Prices and budget page. Runs are traces: a run spread over several traces shows as several runs.</p></>} />
      <ErrorText error={data.error} />
      <FilterChips service={service} model={model} onClear={clear} />
      {data.loading && !rep ? <Loading rows={8} /> : rep && (
        <div className="stack">
          <div className="grid g4">
            <Kpi icon={Workflow} label="Runs shown" value={runs.length} unit="most expensive and busiest" />
            <Kpi icon={Coins} label="Their cost" value={usd(top)} />
            <Kpi icon={Repeat} label="Tool loops" value={rep.loops.length} unit={`${rep.loop_tool_calls}+ calls of one tool`} />
            <Kpi icon={TriangleAlert} label="Runaway runs" value={rep.runaway} unit={`${rep.runaway_llm_calls}+ model calls`} />
          </div>

          {rep.loops.length > 0 && (
            <Card tight title="Tool loops" hint="an agent calling the same tool again and again in one run usually is not converging: a failing tool, a vague result, a prompt that never says stop">
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th className="first">Tool</th><th className="right">Calls in the run</th><th className="last">Trace</th></tr></thead>
                  <tbody>
                    {rep.loops.map((l) => (
                      <tr key={`${l.trace_id}-${l.tool}`} {...openTrace(l.trace_id)}>
                        <td className="first mono strong">{l.tool}</td>
                        <td className="right num"><span className="badge warn">{count(l.count)}</span></td>
                        <td className="last mono small">{l.trace_id}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          <Card tight title="Runs" hint="most expensive first; open one to see every model and tool call in its trace">
            {runs.length === 0 ? (
              <Empty icon={Workflow} title="No runs in this range">
                Runs appear once your services send traces with GenAI spans. See the <Link to={link('/llm')}>LLM overview</Link> for how to set it up.
              </Empty>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th className="first">Run</th>
                      <th className="right">Model calls</th>
                      <th className="right">Tool calls</th>
                      <th className="right">Tokens</th>
                      <th className="right">Longest span</th>
                      <th className="right">Cost</th>
                      <th className="last">Flags</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.map((r) => (
                      <tr key={r.trace_id} {...openTrace(r.trace_id)}>
                        <td className="first">
                          <div className="stack-sm" style={{ gap: 2 }}>
                            <div className="row" style={{ gap: 8 }}>
                              <span className="strong">{r.agent || r.service || 'unknown'}</span>
                              {r.agent && r.service && <span className="subtle small">{r.service}</span>}
                              {r.errors > 0 && <span className="badge error">{r.errors} error{r.errors === 1 ? '' : 's'}</span>}
                            </div>
                            <span className="subtle small">{ago(r.start)}{r.models.length > 0 ? `, ${r.models.join(', ')}` : ''}</span>
                          </div>
                        </td>
                        <td className="right num">{count(r.calls)}</td>
                        <td className="right num">{count(r.tool_calls)}</td>
                        <td className="right num">{count(r.tokens.input + r.tokens.output)}</td>
                        <td className="right num">{ms(r.longest_ms)}</td>
                        <td className="right num strong">{usd(r.cost_usd)}</td>
                        <td className="last">
                          <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                            {r.flags.map((f) => <span key={f} className={`badge ${flagKind(f)}`}>{f}</span>)}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}
    </Page>
  );
}
