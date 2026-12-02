---
title: Failure patterns
description: Retry storms, circuit breakers and cascading failures found in your traces, each with the evidence it rests on.
order: 5
---

Some incidents are not one failing call but a pattern across many: clients
retrying until they overload a dependency, a breaker opening, a failure
spreading upstream. **APM › Failure patterns** finds these in your traces as
they happen and reports each one once per episode.

## Patterns

| Pattern | What it looks like |
|---|---|
| Retry storm | The same call repeated many times within traces, usually against a dependency that is already failing. |
| Circuit breaker | Calls to a dependency stop or fail fast after a burst of errors, then resume. |
| Cascade | Errors starting in one service and appearing, in order, in the services that call it. |

![APM › Failure patterns: episodes on a timeline, with confidence and evidence.](/screens/failure-patterns.webp)

## Evidence and confidence

Each episode lists the evidence: the services and operations involved, the
counts, the time it started and ended, and example traces.

Each episode has a confidence:

| Confidence | Meaning |
|---|---|
| Confirmed | The spans say so explicitly, for example `http.request.resend_count` on retried HTTP calls or a breaker state attribute. |
| Likely | Inferred with strong support, such as sibling attempts of the same call or the callee's own requests failing first. |
| Suspected | Consistent with the pattern, but another explanation fits too (for example, less traffic overall). |
 Instrumentations that record retries (most HTTP clients in recent
OpenTelemetry releases do) make the detection sharper.
