# AI observability (`llm` module)

Feature: cost, tokens, latency and errors of LLM and agent calls, read from
GenAI spans (OpenTelemetry conventions), with a price catalog, chargeback by
attribute, a monthly budget, a savings advisor, detection of tool loops and
runaway runs, and alerts of kind `llm`.
Documentation: `docs/llm.md`.

## How to run

```bash
OOP_ACCOUNT=temporary node qa/llm/test.mjs   # fresh account: every check, writes included
OOP_ACCOUNT=demo node qa/llm/test.mjs        # read-only: loadgen traffic (-llm=20) on the demo
```

## Desk test

| # | Step | Expected |
| --- | --- | --- |
| L1 | `/api/me` | `modules.llm` on |
| L2-L3 | catalog | 30+ prices, Opus 5.5 at $4/$20, cache read $0.40 |
| L4-L5 | invalid range and service | 400, nothing pasted into LogsQL |
| fresh account | spans with known tokens (4 Sonnet with cache, 1 unpriced model, 6 calls of one tool) | exact cost to the cent, snapshot `-20261001` priced as `claude-sonnet-5-5`, agent and tool kept out of the model calls, rate limit error, content capture |
| fresh account | custom price by prefix, chargeback by `app.team`, budget, runaway threshold 3 | cost follows the custom prices, teams split, budget for the month, run with `loop:` and `runaway:` |
| fresh account | `llm` cost alert | preview with a value, saves, invalid metric refused |
| demo | overview, timeline, runs | models priced, smaller-model advice for the summarizer, `search_kb` loops |
| all | portal: LLM overview, Agent runs, Prices and budget, alert editor | renders with no JS error and no failing API call |
