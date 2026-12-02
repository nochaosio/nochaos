# AI observability

What an account's LLM and agent calls cost, how many tokens they use, how fast
and how reliable they are, and where the money goes: by model, service,
operation and team. Companies now run support agents, RAG pipelines and batch
summarizers on several providers at once; the bill arrives at the end of the
month with no owner, and the engineering signals (rate limits, slow models,
agents that loop) live in a different tool than the rest of the stack. This
module puts both next to the traces they belong to.

The feature is the `llm` module (portal section AI, routes `/api/llm/*`). It
fails closed in code like `synthetics`, and since 2026-11-08 `module.llm` is on
for every account in `infra/flags/modules.flagd.json`: turning it
off is one change there (`defaultVariant: "off"`, or a targeting rule).

## How it works

Nothing new is ingested and nothing is precomputed. The account sends traces
as usual, and every view is a LogsQL stats query over its own VictoriaTraces
(`/select/logsql/query`), priced in the API:

```mermaid
flowchart LR
  app[Service with GenAI instrumentation] -->|OTLP traces| ingest[ingestion, Kafka, tenant-router]
  ingest --> vt[(tenant VictoriaTraces)]
  api[api /api/llm/*] -->|LogsQL stats| vt
  alerter[alerter, kind llm] -->|LogsQL stats| vt
  api --> pg[(llm_prices, llm_settings)]
  alerter --> pg
```

Any instrumentation that follows the OpenTelemetry GenAI semantic conventions
works: the Claude and OpenAI SDKs, OpenLLMetry, OpenInference, the LangChain
and LlamaIndex integrations. The attributes read (span attributes unless
noted):

| What | Attributes, first match wins |
| --- | --- |
| a GenAI span | any of `gen_ai.operation.name`, `gen_ai.request.model`, `gen_ai.provider.name`, `gen_ai.system` |
| model | `gen_ai.response.model`, then `gen_ai.request.model` |
| provider | `gen_ai.provider.name`, then `gen_ai.system` |
| input tokens | `gen_ai.usage.input_tokens`, then `gen_ai.usage.prompt_tokens` |
| output tokens | `gen_ai.usage.output_tokens`, then `gen_ai.usage.completion_tokens` |
| cache reads | `gen_ai.usage.cache_read.input_tokens`, then `gen_ai.usage.cache_read_input_tokens` |
| cache writes | `gen_ai.usage.cache_write.input_tokens`, `gen_ai.usage.cache_creation.input_tokens`, `gen_ai.usage.cache_creation_input_tokens` |
| agent, tool | `gen_ai.agent.name`, `gen_ai.tool.name` |
| prompt content | `gen_ai.input.messages`, `gen_ai.output.messages`, `gen_ai.system_instructions`, `gen_ai.prompt`, `gen_ai.completion` |
| service, environment | resource `service.name`, `deployment.environment.name` |

Spans whose operation is `invoke_agent`, `create_agent` or `execute_tool` are
agent steps and tool executions, not model calls: they are counted apart and
never priced. Errors are spans with an error status.

The code: `apps/services/internal/llm` (layer 3: query builders, the price
catalog, pricing, the advisor, runs and loops, the settings store),
`internal/api/llm.go` (routes), `internal/alerts` (kind `llm`).

## Pricing

Cost is priced per model from a catalog: built-in list prices
(`llm.Builtin`, US dollars per million tokens, `llm.PricesAsOf`) with the
account's own entries on top (`llm_prices`, migration 034), for negotiated,
batch or self-hosted prices and fine-tuned models.

- A model id is normalized (cloud prefixes such as `us.anthropic.` and
  snapshot suffixes such as `-20250514`, `@20251101` or `-v1:0` are dropped)
  and matched to the longest catalog key it starts with at a version boundary:
  `claude-sonnet-5-5-20261001` is `claude-sonnet-5-5`, `gpt-4o-mini` is never
  `gpt-4o`.
- The account's entries win, even shorter ones: a custom `claude` prices every
  Claude model.
- Input tokens include cached ones (that is what the conventions say), so cache
  reads and writes are taken out of input and priced at the cache rates (input
  price when the entry has none).
- A model missing from the catalog is counted (calls, tokens) but costs
  nothing; the overview lists it with a link to add a price.

Prices only change how usage is shown: nochaos bills nothing for them.

## Screens and API

| Route | Portal | What |
| --- | --- | --- |
| `GET /api/llm/overview?range=&env=&service=&model=` | AI, LLM overview | totals (calls, errors, tokens, cost, cache ratio, p50/p95/p99), breakdowns by model, service, operation and the attribution attribute, services recording prompt content, unpriced models, advice, and the month against the budget |
| `GET /api/llm/timeline` | the charts | cost per model (6 most expensive, the rest as other), calls and errors, input and output tokens; the bucket follows the range |
| `GET /api/llm/runs` | AI, Agent runs | the 50 most expensive and busiest traces with GenAI spans (priced per model), tools called in loops, runaway runs |
| `GET/PUT /api/llm/settings`, `PUT /api/llm/prices`, `DELETE /api/llm/prices/{model}` | AI, Prices and budget | the catalog, attribution, monthly budget, loop and runaway thresholds |

Reading is open to every member; settings and prices need admin (they change
what everyone sees as cost). The MCP server has `get_llm_overview` and
`list_llm_runs`.

### What makes it more than a dashboard

- **Chargeback.** An account picks the attribute that says who a call is for
  (`span_attr:app.team`, `resource_attr:team`, a customer id) and every view
  splits cost by it. Finance gets an owner per dollar.
- **Budget.** A monthly budget shows the calendar month so far (UTC) and the
  projection at the current pace on the overview; an alert of kind `llm` on
  `cost` notifies before the month ends.
- **Advisor.** For steady traffic (20+ calls of one service, operation and
  model in the range) it proposes, with the 30-day saving at the current
  traffic:
  - a smaller model of the same provider (`Price.Cheaper`) when calls are short
    (at most 400 output and 6000 input tokens on average): classification,
    routing, extraction;
  - prompt caching when prompts average 3000+ input tokens with under 10% read
    from the cache, assuming (conservatively) half of each prompt is a stable
    prefix.
  Every number is an estimate and the screen says so: the advice is to try it
  on a sample, not to switch blindly.
- **Agent loops and runaways.** A tool called `loop_tool_calls` (default 5)
  times or more in one trace is a loop; a trace with `runaway_calls` (default
  25) model calls or more is a runaway. Both are the signature of an agent that
  does not converge and burns tokens.
- **Prompt hygiene.** Services that record prompts or completions in spans
  (content capture on) are listed with a link to Data privacy: masking rules
  apply to these attributes like to any other, or capture can be turned off in
  the instrumentation.

## Alerts

Kind `llm` (`internal/alerts`): `metric` is `cost` (US dollars over the window,
priced with the account's catalog), `tokens`, `calls`, `error_rate` (ratio) or
`latency_p95` (ms); optional `service` and `model` narrow it, and the rule's
environment applies. Windows go up to 24 hours. With no calls in the window,
counts and cost are 0 and error rate and latency are "no data".

## Costs and limits

Each overview runs three LogsQL stats queries over the range (and one more over
the month when a budget is set); runs run three plus one to price the traces
found. Queries are bounded by a 12 s budget and refused with a clear message
when VictoriaTraces runs out of memory for a long range on a busy account
(narrow by service or range). Cardinality is bounded by what spans carry
(services, models, operations, the attribution values).

## Demo and tests

- `loadgen -llm=N` sends N AI traces a minute per tenant: a support agent on
  Sonnet with tools (and the occasional loop), a summarizer on Opus with short
  answers and no cache (what the advisor exists for), embeddings and a small
  OpenAI model rate limited during incidents.
- Unit tests: `internal/llm` (normalization, lookup, cost, overview, advice,
  runs, settings, the client), `internal/alerts` (`TestEvaluateLLM`), portal
  `lib/llm.test.js`; integration: `internal/llm/store_integration_test.go`.
- Queries were checked against VictoriaTraces v0.12.0 (the tenant version)
  with loadgen traffic.

## Next steps

- Time to first token and throughput (`gen_ai.server.time_to_first_token`).
- Quality signals: evaluation scores (`gen_ai.evaluation.*`) next to cost.
- Budgets per team with their own alerts (today: per service or model).
- A rollup to VictoriaMetrics for ranges of months.
