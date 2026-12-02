---
title: AI observability (LLM)
description: What your LLM and agent calls cost, how many tokens they use, how fast and reliable they are, and who the money is for, from the traces you already send.
order: 16
---

Support agents, RAG pipelines and batch summarizers run on several providers
at once, and the bill arrives at the end of the month with no owner. The
**AI** section shows cost, tokens, latency and errors of every model call,
next to the traces they belong to.

## Sending the data

Nothing new to set up: send traces as usual from an instrumentation that
follows the OpenTelemetry GenAI semantic conventions, such as the Claude and
OpenAI SDKs, OpenLLMetry, OpenInference, or the LangChain and LlamaIndex
integrations. **AI › LLM overview** shows a setup snippet with your account's
endpoint.

What is read from each span:

| What | Attributes, first match wins |
|---|---|
| Model | `gen_ai.response.model`, then `gen_ai.request.model` |
| Provider | `gen_ai.provider.name`, then `gen_ai.system` |
| Input tokens | `gen_ai.usage.input_tokens`, then `gen_ai.usage.prompt_tokens` |
| Output tokens | `gen_ai.usage.output_tokens`, then `gen_ai.usage.completion_tokens` |
| Cache reads and writes | `gen_ai.usage.cache_read.input_tokens`, `gen_ai.usage.cache_creation.input_tokens` and their older names |
| Agent and tool | `gen_ai.agent.name`, `gen_ai.tool.name` |

Agent steps and tool executions (`invoke_agent`, `create_agent`,
`execute_tool`) are counted apart and never priced.

## LLM overview

Calls, errors, tokens, cost, cache ratio and latency (p50, p95, p99), over
time and broken down by model, service, operation and the attribution
attribute (below). Click a model or a service to filter the page; the chips
remove the filter.

## Prices and budget

Cost is computed from a price catalog in US dollars per million tokens: list
prices for the common models, plus your own entries for negotiated, batch or
self-hosted prices and fine-tuned models. Your entries win, and removing one
brings the list price back. A model id like
`us.anthropic.claude-sonnet-5-5-20261001-v1:0` is matched to
`claude-sonnet-5-5`. A model with no price is counted but shows no cost, with
a link to add one.

The same page sets:

- **Attribution**: the span or resource attribute that says who a call is for
  (`app.team`, a customer id). Every view then splits cost by it.
- **Monthly budget**: the overview shows the month so far and the projection
  at the current pace.
- **Loop and runaway thresholds** for agent runs.

Prices only change how usage is shown: nochaos does not bill for them.

## Agent runs

Every trace with model calls is a run. **AI › Agent runs** lists the most
expensive and busiest ones, with:

- **Tool loops**: one tool called 5 times or more in a run (an agent that does
  not converge);
- **Runaway runs**: 25 model calls or more in one run.

Each run opens its trace.

## Advice

For steady traffic, the overview proposes a cheaper model of the same
provider when calls are short, and prompt caching when long prompts are
rarely read from the cache, each with the estimated saving over 30 days. They
are estimates: try them on a sample first.

## Alerts

An [alert rule](/respond/alerts/) of kind **LLM** watches `cost`, `tokens`,
`calls`, `error_rate` or `latency_p95`, for the whole account or one service
or model. A `cost` alert is how you hear about the budget before the month
ends.

## Prompts in spans

Services that record prompt or completion content in spans are listed on the
overview with a link to [Data privacy](/account/data-privacy/): masking rules
apply to those attributes like to any other.
