---
title: "Session replay"
description: "Playback of recorded browser sessions with public share links."
order: 24
---

Playback of a recorded browser session next to its signals. The user opens a session, the portal streams the rrweb events and plays them with a timeline, markers and an inspector. A member can create a public link with an expiry for one session.

## At a glance

| | |
|---|---|
| Module id and flag | `replay`, `module.replay`, on by default (`apps/services/plugins/replay/plugin.yaml`) |
| Menu | none of its own. Playback lives inside `/sessions/:id`, which belongs to `rum` (`apps/portal/src/lib/features.js`) |
| Portal | `apps/portal/src/pages/SessionReplay.jsx` (player, share dialog, `SharedReplay` for `/share/:token`), `apps/portal/src/lib/replayer.js` |
| API | 5 routes under `/api/sessions/{id}/` (`events`, `chunks/{seq}`, `share`), plus 2 public routes under `/api/public/sessions/{token}` that are not in the manifest |
| Backend code | `apps/services/internal/api/rum_sessions.go` (`streamEvents`, `sessionChunk`), `rum_share.go`, `rum_jobs.go`; packages `internal/objstore`, `internal/rumstore` (`share.go`); recording side in `internal/collector` |
| Processes | `rum-collector` (writes chunks), `api` (streams them) |
| Background jobs | none of its own; `rum-retention` and `rum-storage` (owned by `rum`) delete recordings and publish the storage quota |
| Stream jobs (Flink) | none |
| Storage | PostgreSQL `rum_share_links`; chunk references in `rum_sessions.chunks` (owned by `rum`); the recordings live in an S3 bucket (Garage) |
| Open-source tools | rrweb, Garage (S3), minio-go client |
| Needs modules | `rum` |
| Tests | 3 unit test files; e2e `e2e/suites/web` (replay and share links when the plan includes replay) |

## Write path

```mermaid
flowchart LR
    sdk["Browser SDK, rrweb recorder"] -->|"POST /v1/rum/events"| col["rum-collector"]
    col -->|"limits: replay?"| plan["edition limits"]
    col -->|"1. PutChunk (gzip)"| s3[("Garage bucket sessions")]
    col -->|"2. ApplyFlush with ChunkRef"| pg[("PostgreSQL rum_sessions.chunks")]
```

- The recording flag of a session is fixed when the session is created: `Replay: plan.RUM.Replay` in `resolve` (`apps/services/internal/collector/service.go`).
- Only when `state.Replay` is true does `Ingest` gzip the batch and store it with `objstore.PutChunk`. The key is `tenants/<tenant>/YYYY/MM/DD/<session>/chunks/NNNNNN.json.gz` (`apps/services/internal/objstore/objstore.go`).
- The chunk reference (seq, key, time range, size) is appended to the session row by `rumstore.ApplyFlush`.
- Each acknowledgement carries `replay: true or false`. `docs/rum.md` says the SDK stops the DOM recording when it reads `false`; the SDK side was not verified.
- Limits per session: 16 MiB compressed and 4 hours (`RUM{MaxSessionBytes, MaxSessionHours}` from the edition's limits). Per organization: the `sessions` storage limit.

## Read path

```mermaid
flowchart LR
    page["SessionReplay.jsx, replayer.js"] -->|"GET /api/sessions/{id}/events"| api["api (rum_sessions.go)"]
    api -->|"module.replay check"| gate["auth_modules.go replayRoute"]
    api -->|"session and chunk list"| pg[("PostgreSQL rum_sessions")]
    api -->|"OpenChunk per chunk"| s3[("Garage bucket sessions")]
    api -->|"NDJSON, flushed per chunk"| page
    pub["/share/:token"] -->|"GET /api/public/sessions/{token}/events"| api
```

- `replayRoute` in `apps/services/internal/api/auth_modules.go` assigns paths ending in `/events` or containing `/chunks/` or `/share` to `replay`; the rest of `/api/sessions` stays with `rum`.
- `streamEvents` writes one rrweb event per line and flushes per chunk, so the player starts before the download ends. `?from=&to=` skip chunks outside the window; chunk 1 is never skipped.
- `apps/portal/src/lib/replayer.js` uses the bare rrweb `Replayer`, builds it once the first snapshot arrived and adds later events as they stream in.
- `sessionChunk` returns one stored chunk still gzipped (`OpenChunkRaw`).
- Share links (`rum_share.go`, `internal/rumstore/share.go`): default 7 days, at most 30 days, only the SHA-256 of the token is stored. The public routes strip the user, the user agent and the attributes, and answer 404 for a suspended or deleted account.
- An MCP key can never call these routes (`mcpAllowed` in `apps/services/internal/api/mcp.go`).

## Data

- Recordings: gzip JSON arrays of rrweb events, one object per batch, in the bucket named by `S3_BUCKET` (default `sessions`).
- `rum_share_links` (migration `016_rum_sessions.sql`): `token_hash`, `created_by`, `expires_at`, `revoked_at`, with a foreign key to `rum_sessions` that deletes links with the session.
- Retention: 7 days for the `sessions` signal on every plan. `rum-retention` deletes the day prefix in the bucket first, then the index rows (`apps/services/internal/api/rum_jobs.go`).
- A privacy erasure request deletes the sessions of a user and their recording prefix (`rumErase`). Account deletion deletes the tenant prefix (`apps/services/internal/api/account_deletion.go`).

## When something is down

- Object storage not configured in the API (`s.objects == nil`): `/events` answers 503 "session replay storage is not configured"; `/chunks/{seq}` answers 404.
- A session without a recording: `/events` answers 404 with a message about the plan; the portal shows the signals with a "No recording" banner (`SessionReplay.jsx`).
- A chunk cannot be read mid-stream: the response is already committed, so the API logs and stops. The replay is truncated instead of hanging.
- `PutChunk` fails at ingestion: the batch is refused with 500 and counted in a `rejectedObjstore` metric; the index is not updated.
- Storage quota reached: the collector answers 429 with `Retry-After: 300`; a session over its cap gets 413.
- Missing batches: the session is marked `has_gaps`, the API sets `X-Session-Lossy: true` and the portal shows a "Lossy replay" banner.
- No Flink job is involved.

## Maturity

Score: 2 of 5 (Session replay, docs/maturity.md).

What works: the UI no longer offers an upgrade that does not exist.
What is left:
- No plan records sessions (a business decision), per docs/maturity.md.
- The plan catalog in code turns replay on for the paid plans, which contradicts docs/rum.md and docs/maturity.md. Seen in code.
- No Go test file targets `streamEvents`, `sessionChunk` or the share handlers directly. Seen in code.
- The public share routes are registered with `rt.public`; whether `module.replay` off also closes them was not verified.

Migration to a plugin: step 1 of 5 (manifest only).
What blocks the next step: the handlers are methods of `api.Server` in files shared with `rum`; the chunk list lives in `rum_sessions`, a table of another module; chunks are written by the `rum-collector` binary of `rum`; retention and quota run in the `rum` jobs; route ownership is a special case in `auth_modules.go` (`replayRoute`), not a path prefix.

## Decisions worth knowing

- Two modules: `rum` is the product, `replay` is the playback. The flag decides what the account sees, the plan decides what is stored (`docs/rum.md`).
- The bare rrweb `Replayer` is used instead of rrweb-player, because the portal paints its own controls (`apps/portal/src/lib/replayer.js`).
- A public link stores only the token hash and is capped at 30 days: an unbounded link is a permanent unauthenticated copy of a session (`apps/services/internal/rumstore/share.go`).
- A first batch without a full snapshot is refused, since it could never be replayed (`apps/services/internal/collector/service.go`).
- The day partition of a chunk comes from the session start, so a session that spans midnight stays in one prefix (`apps/services/internal/objstore/objstore.go`).
