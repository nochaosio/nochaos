# Security: two-factor authentication

A nochaos user can protect the sign-in with a second factor: a 6-digit
code from an authenticator app (TOTP, RFC 6238) on top of the password, with
10 single-use recovery codes for a lost phone. The owner of an account can
require it from every member. Issue #94, item 94.6 (RF-21.14).

## For users

Settings, Security, **Turn on two-factor authentication**:

1. Confirm the password.
2. Scan the QR code with an authenticator app (Google Authenticator,
   Microsoft Authenticator, 1Password, Aegis...) or type the key by hand.
3. Type the code the app shows. Two-factor authentication is on only after a
   valid code, so a QR code that was never scanned cannot lock anyone out.
4. Save the 10 recovery codes (copy or download). They are shown once.

Signing in then asks for the code after the password. **Use a recovery code**
signs in with one of the saved codes instead; each works once, and an e-mail
tells the user that one was used and how many are left. New codes (password
and a current code) replace every old one.

Turning it off needs the password and a current code (or a recovery code). It
cannot be turned off while an account the user belongs to requires it.
Turning it on or off signs out every other session of the user.

## For account owners

Settings, Security, **Account policy**: the owner can require two-factor
authentication for every member. The owner must have it on first. Members
without it can still sign in, but the portal shows only the set-up screen
(and a sign-out button) until it is on; the API answers every other call with
`403 {"error": ..., "mfa_enrolment_required": true}`. The Members page shows
a 2FA badge next to each member who has it, and the policy card lists who does
not. Only the owner changes the policy.

## API

All bodies are JSON. Codes accept spaces; recovery codes accept any case,
spaces or dashes.

| Call | Who | Body | Answer |
|---|---|---|---|
| `POST /api/auth/login` | public | `{login, password}` | without 2FA: `200 {tenant}` and the session cookie, as before. With 2FA: `200 {mfa_required: true, mfa_token, expires_in: 300}` and **no session** |
| `POST /api/auth/login/mfa` | public | `{mfa_token, code}` or `{mfa_token, recovery_code}` | `200 {tenant}` plus the session cookie; `recovery_codes_left` when a recovery code was used. `401` wrong code or expired token, `429` locked |
| `GET /api/auth/mfa` | signed in | | `{enabled, pending, recovery_codes_left, enabled_at, required_by: [account names], configured}` |
| `POST /api/auth/mfa/enrol` | signed in | `{password}` | `{secret, otpauth_uri, qr_svg}`; `409` when already on, `503` when the platform has no `NOTIFY_KEY` |
| `POST /api/auth/mfa/confirm` | signed in | `{code}` | `{recovery_codes: [10]}`, shown once; `400` wrong code |
| `POST /api/auth/mfa/recovery-codes` | signed in | `{password, code \| recovery_code}` | `{recovery_codes: [10]}`; the old ones stop working |
| `POST /api/auth/mfa/disable` | signed in | `{password, code \| recovery_code}` | `204`; `409` while an account requires it |
| `GET /api/account/security` | any member | | `{require_mfa, members_without_mfa: [usernames]}` |
| `PUT /api/account/security` | owner | `{require_mfa: bool}` | as GET; `409` when the owner has no 2FA |

`GET /api/me` gains `mfa: {enabled, required, enrolment_required}` (an
additive field). `GET /api/members` gains `mfa` per member.

The `/api/auth/mfa/*` calls are refused for the demo session and for MCP keys
(they are not a person's sign-in). Temporary accounts cannot enrol.

## How it works

- **TOTP.** `internal/totp`, standard library only (`crypto/hmac`,
  `crypto/sha1`): HMAC-SHA1, 30 s steps, 6 digits, 160-bit secrets, one step
  of clock drift accepted either way. Tested against the RFC 6238 and
  RFC 4226 vectors.
- **No replay.** `user_mfa.last_step` holds the last step accepted; a code of
  that step or an earlier one is refused, and the step is recorded with
  `UPDATE ... WHERE last_step < $step`, so of two requests with the same code
  only one wins.
- **Secret at rest.** Sealed with AES-256-GCM by the same cipher as the
  notification channel URLs (`notify.Cipher`, key `NOTIFY_KEY`), with the
  user id and the kind `totp` as additional data: a sealed secret copied to
  another user (or used as a channel URL) does not open. A database dump
  yields no usable secret. **Rotating `NOTIFY_KEY` disables every
  second factor** (the secrets no longer open): users would need
  `admin mfa-reset` or a recovery code. Keep the key in the vault.
- **Recovery codes.** 10 codes of 80 random bits (`xxxx-xxxx-xxxx-xxxx`),
  stored as SHA-256 of user id and normalized code in `user_recovery_codes`;
  spent with `UPDATE ... SET used_at = now() WHERE used_at IS NULL`.
- **Second step token.** 256 random bits handed to the client; Redis keeps
  only its SHA-256 (`oop:mfa:<hash>`, `{user, login}`) for 5 minutes. It is
  bound to the user, deleted when it opens a session (single use: of two
  requests one gets the session) and deleted when the user gets locked.
- **Lockout.** Wrong codes count per user (`oop:rl:mfafail-user:<id>`): 10 in
  15 minutes lock the second factor (also with the right code) for the rest of
  the window, like 10 wrong passwords lock a login. They also count toward the
  per-address failed sign-in limit. Wrong passwords on the 2FA settings count
  in the same per-user counter. The password counters of the login are reset
  only once the code is right.
- **Sessions.** A session opened through the second step (or that enrolled)
  carries `mfa=1` in its Redis hash, so the account policy check costs nothing
  for it. Other sessions check the policy (cached 5 s per account) and the
  user's state.
- **QR code.** Drawn by the API as a small SVG from `rsc.io/qr` (BSD, by Russ
  Cox, no dependencies, about 1,600 lines including its PNG writer). The portal had no QR
  library; generating it server side keeps the portal free of a new
  dependency and keeps the secret out of any third-party script. The portal
  shows the SVG as an `<img>` (a data URI), never as markup. The key and the
  `otpauth://` URI are shown as text for manual entry.

## Other ways in

| Path | With 2FA on |
|---|---|
| API keys (ingestion) | unchanged: they authenticate telemetry, not people |
| MCP keys | unchanged: created by a signed-in member, read-only, revoked with the member |
| Password reset | resets the password and ends every session; the next sign-in still asks for the code |
| Invitations | accepting creates a new user (no 2FA yet) or joins with an open session; a strict account sends a new member to enrol right away |
| Demo, temporary accounts | no second factor (shared or disposable users) |
| SSO | none in the platform |

## Support: lost phone and recovery codes

When a user lost the phone and every recovery code, check who is asking (the
account owner confirms, or the request comes from the e-mail on file), then:

    kubectl -n oop-platform exec deploy/api -- admin mfa-reset -user ana

The password alone signs in again; the user should turn two-factor
authentication back on right away (an account that requires it sends them to
the set-up screen).

## Client address

The per-address limits (failed sign-ins, sign-up, password reset,
invitations, contact, demo) and the `ip` of audit events use the address
the API derives from the request. A client can send any `X-Forwarded-For`
it likes, so only the entries our own proxies append are read:

- Envoy runs with `use_remote_address: true` and `xff_num_trusted_hops: 0`:
  it appends the address of the peer it accepted the connection from and
  trusts nothing in front of it. In `make dev` it is set on both listeners
  of `dev/config/envoy.yaml`; the Helm charts (nochaos-helm-charts) set the same
  (`edge.trustedHops`, default 0).
- The API takes the entry `CLIENT_IP_XFF_HOPS` positions from the right
  (default 1: Envoy alone). Anything to the left of it was written by the
  client and is ignored. Raise it only when another proxy that appends its
  peer sits in front of Envoy, and never past the number of such proxies.
- Behind the Cloudflare tunnel that entry is always a cloudflared pod, so
  `CLIENT_IP_HEADER=CF-Connecting-IP` gives the visitor's address. It is
  read only when the Envoy-appended entry is in `CLIENT_IP_TRUSTED_PROXIES`
  (the cloudflared pod network, or Cloudflare's published ranges for a
  public origin); otherwise the header is ignored.
- The API must not be reachable without Envoy: a direct client could
  write the last entry itself.
- The ingestion gate (`authz`) reads the client address the same way
  (`CLIENT_IP_XFF_HOPS`; Envoy passes `X-Forwarded-For` to it). It allows
  `BAD_KEYS_PER_MINUTE` (default 600) requests with a missing or unknown
  key per address; past that it answers `429` without a Redis lookup. Keys
  that are ingesting keep working: an address over the limit is still
  served the keys the gate has in its cache. IPv6 addresses count per /64.

## Not done yet

- WebAuthn (security keys, passkeys): the next factor, planned after TOTP.
- An owner cannot reset a member's second factor from the portal; support
  runs `admin mfa-reset`.
- Sessions opened with only a password before the owner turned the policy on
  are held at the set-up screen, not signed out.
