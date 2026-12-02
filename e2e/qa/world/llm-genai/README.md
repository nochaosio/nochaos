# LLM app: GenAI spans from the openai SDK, read by the llm module

A support-bot backend calling an OpenAI-compatible API through the official
`openai` Python SDK, traced by `opentelemetry-instrumentation-openai-v2`
(GenAI semantic conventions, zero-code with `opentelemetry-instrument`). The
model server is a local fake with fixed token usage, so cost is exact.

| Part | What it does |
| --- | --- |
| `fake_openai.py` | `/v1/chat/completions`: `gpt-5-mini` -> 1200 in / 300 out, response model `gpt-5-mini-2025-08-07`; `gpt-5` -> 2000 in / 500 out, `gpt-5-2025-08-07`; a prompt with `RATE_LIMIT` -> HTTP 429 |
| `app.py` | 15 SERVER spans `POST /ask`, each one SDK call (`max_retries=0`): 10 x gpt-5-mini, 3 x gpt-5, 2 x gpt-5-mini rate-limited |

## Expected (exact, `/api/llm/overview?service=...`)

| Check | Expected |
| --- | --- |
| calls | 15, error rate 2/15 |
| tokens | input 18000, output 4500 |
| cost (catalog: gpt-5-mini $0.25/$2, gpt-5 $1.25/$10 per 1M) | 10 x (1200 x 0.25 + 300 x 2)/1e6 + 3 x (2000 x 1.25 + 500 x 10)/1e6 = **$0.0315** (snapshots priced as their model) |
| unpriced models | none |
| per model | one row per model: gpt-5-mini 12 calls / 2 errors, gpt-5 3 calls (**fails: platform #111**, the failed calls have no response model and land in a separate `gpt-5-mini` row at 100 % errors) |
| per service | 15 calls, 2 errors, $0.0315 |
| APM | 15 SERVER requests, a CLIENT `chat gpt-5...` child with `gen_ai.*` |

Run: `qa/world/run.sh llm-genai` (about 1.5 min).
