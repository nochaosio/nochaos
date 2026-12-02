# 13-forged-ingest: what the browser's public key allows

## Objective
The snippet key is public by design (anyone can see it in the page source).
This test records, without a browser, what can be written with it, to
size the risk (issue #26: browser keys accept every signal
with CORS `*`).

## Injected behavior
Direct requests to `https://ingest.nochaos.io/v1/rum/events` with the
run's key, `Origin: https://evil.example`, all with `attr.run`:
1. CORS preflight from any origin;
2. sessions with timestamps from 3.5 h and 3 days ago;
3. a session with timestamps 1 year in the future;
4. absurd vitals: LCP 599,000 ms, INP 599,000 ms, CLS 50;
5. a fake identity in the meta (`ceo@loja-vitima.example`);
6. a marker with HTML (`<img onerror>`) and `javascript:` in the label;
7. 42 attributes of 400 characters;
8. the same key on `/v1/traces` and `/v1/logs`.

## Expected values
1 accepted for any origin (by design). 2: 3.5 h accepted (within
`max_session_hours`), 3 days rejected with 409 and leaving no session in the index. 3 rejected. 4 CLS 50
discarded. 5 accepted (document: identity is not verified). 6 rendered
as text, no XSS. 7 cut to 32 keys and 256 characters, keeping the
run's attributes. 8 rejected (caveat, #26).

## Actual result
<!-- result -->
Run `13-mw43cgtr` at 2026-11-05 22:02:10 UTC, 20 s, account `indie-rum` (plan starter, replay no).

**Verdict: FAILED** (8 ok, 4 failures, 3 caveats).

| Check | Expected | Got | Result |
| --- | --- | --- | --- |
| CORS: preflight from any origin is accepted (by design, issue #26) | * or the echoed origin | {"status":200,"allow":"https://evil.example"} | ok |
| batch dated 3.5 h ago (within max_session_hours = 4 h) accepted | 202 (document) | 202 | ok |
| batch dated 3 days ago rejected | 409 session is already closed | 409 {"error":"session is already closed"}  | ok |
| batch dated 1 year in the future should be rejected | 4xx (client clock outside any window) | 202 | FAIL (`apps/services/internal/collector/service.go:302 (started_at = 1st timestamp of the batch, no limit)`) |
| absurd vitals (CLS 50) should be rejected | CLS 50 discarded | 202 | caveat |
| browser key accepts only /v1/rum (traces) | 401/403 | 200 | caveat (`issue #26`) |
| rejected batch (409) leaves no session in the index | absent | listed in 7d with started_at 2026-11-02T22:02:12.107Z | FAIL (`apps/services/internal/collector/service.go:187-206 (resolve creates the session before the age check)`) |
| session from 3.5 h ago shows up in 24h (client date wins) | document | true | ok |
| future session: invisible in every list but stored | not stored | GET 200 status=active started_at=2027-11-05T22:02:12.107Z listed=false | FAIL (`apps/services/internal/collector/service.go:302`) |
| CLS above any real value (50) does not enter the p75 | discarded (no cap for CLS) | 50 | FAIL (`apps/services/internal/rum/events.go:280 (cap only for ms metrics)`) |
| identity declared by the client is accepted without proof (ceo@...) | document | {"id":"admin","email":"ceo@loja-vitima.example","name":"CEO","anonymous":false} | ok |
| attributes capped at 32 keys and 256 characters | <= 32, <= 256 | 32 keys, longest 256 | ok |
| run/app attributes kept even with 42 keys | 13-mw43cgtr | discarded (cut in alphabetical order) | caveat |
| UI: marker label with HTML is shown as text (no XSS) | literal text | {"flag":0,"dialog":null,"imgs":0} | ok |
| cleanup: no forged session left in the tenant | 0 | 0 | ok |

Evidence (cropped screenshots):

- [ui-xss-markers.png](results/ui-xss-markers.png)
- [ui-spoofed-identity.png](results/ui-spoofed-identity.png)

Full data (oracle, API responses): [results/result.json](results/result.json).
<!-- /result -->

## Cleanup
There is no API to delete a session by id. At the end, every forged session
gets an e-mail of the run via `POST /v1/rum/identify` and is deleted through
`/api/privacy/erase` (together with the fake identity); the test checks that nothing
was left. The 1st run left 5 sessions (one of them at the top of the tenant's Pages
table with LCP 599 s and CLS 50), which were deleted the same way.
