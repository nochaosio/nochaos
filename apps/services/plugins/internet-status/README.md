# internet-status

The globe of the top bar: is it us, or is it them?

Reads the **official status feeds** of 28 services teams depend on, every 2
minutes, and answers each one's state, its ongoing incidents and a day of
history.

| Category | Services |
|---|---|
| Cloud | AWS, Google Cloud, Microsoft Azure, DigitalOcean, MongoDB Atlas, Supabase, HashiCorp |
| CDN and hosting | Cloudflare, Vercel, Netlify |
| Developer tools | GitHub, GitLab, npm, Docker Hub, Atlassian, Linear, Sentry, Figma |
| AI | OpenAI, Anthropic |
| Communication | Slack, Discord, Zoom, Twilio |
| Productivity | Notion, Dropbox |
| Commerce and social | Shopify, Reddit |

## What it adds

| | |
|---|---|
| Route | `GET /api/internet-status` (any member; `?history=1` adds the day of checks) |
| Job | `poll`, every 2 minutes |
| Flag | `module.internet-status`, on by default |
| Needs | the `internet-egress` capability (the platform must reach the status pages) |
| Stores | nothing (latest results and history in memory) |

## Decisions worth knowing

- **A feed that fails is `unknown`, never `operational`.** A status page
  that is down must not read as "all good".
- **Fixed URLs.** The list of feeds is in the code; no user input reaches a
  request.
- **Limits.** 10 s per feed, 6 MB per answer, 8 feeds at a time.
- **History is in memory.** It starts empty when the platform starts.

## Add a service

Services on Atlassian Statuspage need one line in `Providers` (`status.go`).
Others need a parser (see `parseAWS`, `parseGCP`) and a test with a sample of
their feed.

## Test

```sh
go test ./...                                      # unit + conformance
INTERNET_STATUS_LIVE=1 go test -run Live -v ./...        # the 28 real feeds
```
