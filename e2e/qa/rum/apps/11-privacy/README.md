# 11-privacy: masking in the browser and LGPD erasure

## Objective
Prove what leaves the browser (not just what the platform stores) at each
privacy level, and that erasure (Data privacy) removes the data subject's sessions
without touching the others.

## Injected behavior
A form with name, e-mail, password, phone, card (`4111 1111 1111 1111`) and a
textarea; a `.pii` paragraph (CPF) in `maskSelectors`; a `.secret-block`
block (balance) in `blockSelectors`; public text; a url with
`?token=tok-QA-11-secreto`. The batches the SDK sends are captured in the page
and decompressed before they leave (a `fetch` wrapper).

## Steps
1. "Data subject" visitor (privacy balanced) types everything, `identify(titular.qa@…)`.
2. Strict visitor types everything.
3. "Other person" visitor (balanced) with another e-mail.
4. `POST /api/privacy/erase` with `Titular.QA@example.com` (capitals).

## Expected values
balanced: no typed value in the batches; CPF and balance absent; public text
present. strict: nothing typed and no page text. Query token
out of the index (and ideally out of the browser). Plan without replay: 0 bytes in the
bucket. Erasure: 202, "1 session(s) … deleted", data subject session 404,
the other two intact.

## Actual result
<!-- result -->
Run `11-mw43bk4d` at 2026-11-05 22:01:27 UTC, 42 s, account `indie-rum` (plan starter, replay no).

**Verdict: FAILED** (23 ok, 2 failures, 1 caveats).

| Check | Expected | Got | Result |
| --- | --- | --- | --- |
| capture: sent batches were read | > 1 KB | 6600 / 6519 | ok |
| balanced: value typed in #nome does not leave the browser | absent | absent | ok |
| balanced: value typed in #email does not leave the browser | absent | absent | ok |
| balanced: value typed in #senha does not leave the browser | absent | absent | ok |
| balanced: value typed in #tel does not leave the browser | absent | absent | ok |
| balanced: value typed in #cartao does not leave the browser | absent | absent | ok |
| balanced: value typed in #obs does not leave the browser | absent | absent | ok |
| balanced: maskSelectors .pii masks the CPF | absent | absent | ok |
| balanced: blockSelectors does not send the balance | absent | absent | ok |
| balanced: public text stays in the batch (useful replay) | present | present | ok |
| strict: value of #nome does not leave | absent | absent | ok |
| strict: value of #email does not leave | absent | absent | ok |
| strict: value of #senha does not leave | absent | absent | ok |
| strict: value of #tel does not leave | absent | absent | ok |
| strict: value of #cartao does not leave | absent | absent | ok |
| strict: value of #obs does not leave | absent | absent | ok |
| strict: page text masked | absent | absent | ok |
| query string with token does not leave the browser | absent from batch | PRESENT in batch (rrweb meta href) | caveat (`apps/sdk-browser/src/index.ts:89 (rrweb records location.href); vitals.ts:190 only cleans the vitals url`) |
| 3 sessions | 3 | 3 | ok |
| index: token removed from entry_url/urls/page views | absent | absent | ok |
| index: no typed values | absent | ok | ok |
| plan without replay: nothing stored in the bucket | replay=false, 0 bytes | ["false/0","false/0","false/0"] | ok |
| erasure request accepted | 202 | 502   | FAIL |
| response reports 1 session deleted | 1 session(s) ... deleted | — | FAIL |
| data subject session is gone | 404 | removed | ok |
| other sessions intact | 2 | 2 | ok |

Collector responses seen by the browser: `/v1/rum/events 202` × 6, `/v1/rum/sessions/:id/close 200` × 3.

Evidence (cropped screenshots):

- [ui-privacy-erasure.png](results/ui-privacy-erasure.png)

Full data (oracle, API responses): [results/result.json](results/result.json).
<!-- /result -->

## Analysis
In the 1st run the test replaced the wrong snippet line and the CPF and the balance
showed up in the batch: a test error (the `maskSelectors`/`blockSelectors` options
were not active), fixed and repeated.

Masking happens in the browser as documented. With no replay in the plan, the
SDK still sends the whole DOM (rrweb) on every visit and the collector discards it
(RUM-08, bandwidth and privacy). The `href` with the query string leaves the browser
in the rrweb Meta event and in network urls; the index removes it, but on a plan with
replay the chunk stored in the bucket would keep the token (M-04).
