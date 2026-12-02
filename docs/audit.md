# Account audit log

Every account keeps a record of who changed what, when and from where:
sign-ins, members, API and MCP keys, environments, data privacy, alert rules,
notification channels, dashboards and configuration as code. Owners and
admins read it in the portal under **Settings > Audit log**, filter it and
export it as CSV. It answers the usual B2B compliance question ("who revoked
this key, who removed that member?") and closes item 94.10 of issue #94.

## What is recorded

One row per change in `audit_events` (migration `044_audit_log.sql`):

| Column | Meaning |
| --- | --- |
| `tenant_id` | the account |
| `at` | when the change was made |
| `actor_user_id`, `actor_email` | who made it; the email is a snapshot, so the row keeps the address the actor had at the time |
| `actor_kind` | `user` (a person with a session), `api_key` (a call made with a key), `system` (the platform, such as a payment provider callback) or `support` (an operator with the `admin` command) |
| `action` | `domain.verb`, such as `api_key.create` |
| `target_type`, `target_id`, `target_label` | what was changed, with a readable label (an email, a rule name) |
| `ip`, `user_agent` | where the request came from (the same client address the rate limits use) |
| `details` | a small JSON document with what changed, never a secret |

The index is `(tenant_id, at DESC, id DESC)`: a page of the log is one index
range.

### Audited actions

| Action | When |
| --- | --- |
| `auth.login` | a member signs in (written in the account the session opens) |
| `auth.login_failure` | a wrong password for a known user, in every account the user belongs to; an unknown login has no account and writes nothing |
| `auth.password_change` | a password is changed with a reset link, in every account the user belongs to |
| `auth.mfa_enable`, `auth.mfa_disable` | a member turns two-factor authentication on or off (docs/security.md) |
| `auth.mfa_recovery_codes` | a member generates new recovery codes (the old ones stop working) |
| `member.invite`, `member.invite_revoke` | an invitation is sent or revoked |
| `member.join` | someone accepts an invitation (new user or existing one) |
| `member.role_change` | a role changes (`details.from`, `details.to`) |
| `member.remove`, `member.leave` | a member is removed, or leaves |
| `api_key.create`, `api_key.revoke` | ingestion API keys |
| `mcp_key.create`, `mcp_key.revoke` | MCP keys (environment and expiry in `details`) |
| `environment.create`, `environment.delete` | environments |
| `privacy.policy_update` | the privacy rules change: rules added, changed and removed by name, drop keys added and removed |
| `privacy.erasure_request` | an erasure request (status and signals, never the value being erased) |
| `alert_rule.create`, `alert_rule.update`, `alert_rule.delete` | alert rules (kind, severity, threshold, window; never the query). A rule removed because the probe or SLO it watched was deleted carries `details.reason` and the `probe_id` or `slo_id` |
| `probe.delete`, `slo.delete` | a synthetic probe or an SLO is deleted; the alert rules that watched it are deleted in the same transaction (`details.alert_rules_deleted`) |
| `notification_channel.create`, `.update`, `.delete` | notification channels (kind, severity, environment, whether the destination changed; never the URL or address) |
| `llm.settings_update` | AI observability settings change (attribution, monthly budget, loop and runaway limits, as saved) |
| `llm.price_set`, `llm.price_delete` | one of the account's own LLM prices is added, replaced or removed (the model is the target; prices per million tokens in `details`) |
| `dashboard.delete` | a dashboard is deleted (its title is the label) |
| `config.apply` | a configuration-as-code document is applied (counts of creates, updates, deletes and unchanged per kind, whether prune was on; never the document). Dry runs are not written ([config-as-code.md](config-as-code.md)) |
| `module.optin` | an operator turns a module on or off with `admin module-optin` (actor `support`) |
| `account.events_set` | events are turned on or off |
| `account.delete_request` | the owner (or an operator) requests the account's deletion |
| `account.security_update` | the owner requires two-factor authentication for every member, or stops requiring it |

Refused requests (wrong role, validation errors, a key already revoked) write
nothing: a row means the change happened.

## How it is written

All writes go through one helper, package `internal/audit`:

- When the change runs in a transaction (creating an API key, an MCP key, an
  invitation, an alert rule or a notification channel, updating an alert
  rule, requesting the account's deletion, saving the privacy rules), the
  handler puts the event in the request context (`audit.With`) and the store
  writes it inside that transaction just before it commits (`audit.InTx`).
  The change and its row commit together or not at all.
- Otherwise the handler writes the row right after the change succeeds
  (`Server.audit`). A failure to write it is logged and counted
  (`oop_api_audit_write_errors_total`), never undoes the change.

`audit.Write` redacts `details` before the insert: any key that names a
password, secret, token, salt, hash, URL, webhook, cookie, credential or
signature loses its value (keys ending in `_id` are identifiers and stay), any
string that starts like a credential or an address (`https://`, `oop_`,
`mcp_`, `hb_`, `Bearer `) is replaced, unknown structured values are dropped,
long strings are cut and an oversized document becomes `{"truncated":true}`.
The handlers also build `details` from explicit fields, never from the request
body.

## Reading it

`GET /api/audit?from=&to=&actor=&action=&cursor=&limit=` (owner and admin; a
member or viewer gets 403):

- `from`, `to`: a date (`2026-11-01`, `to` includes that day) or an RFC 3339
  time (`to` exclusive).
- `actor`: part of the actor's email, an actor kind (`support`) or a user id.
- `action`: one action (`api_key.create`) or a domain (`api_key`).
- `limit`: up to 200 (default 50). The answer is
  `{"events": [...], "next_cursor": "..."}`, newest first; pass `next_cursor`
  back as `cursor` for the next page. It is empty on the last page.

`GET /api/audit/export` takes the same filter and answers a CSV file (at most
50,000 rows per export: narrow the dates for more). Cells that a spreadsheet
would run as a formula are prefixed with `'`.

## Retention and deletion

Rows are kept for 400 days (`audit.Retention`). The API's hourly cleanup job,
the one that prunes the MCP call log, deletes older rows. When an account is
deleted, its rows go with the rest of its data (`PurgeAccountData`).

## Not covered yet

- Per-field before and after values of alert rules and channels: `details`
  keeps the new shape only.
- Edits of SLOs, probes, incidents, notebooks, dashboards (other than
  deletion).
- Password changes while signed in: the portal only changes passwords with a
  reset link today.
