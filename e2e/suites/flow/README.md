# flow
Telemetry Flow (main menu > Telemetry flow, module `flow`): the lab's health, a capture of the live synthetic stream and Flink SQL over it through the API proxy, captures selected by resource attributes only (host.name wildcard, two pairs, resource.<key> in the condition, malformed pairs 400), then the portal at 1440 and 390 px (main-menu entry, canvas in the frame, capture and SQL with the board's own buttons, panel view, no horizontal scroll, English UI, readable fonts), and a flag-off account (404, no menu entry).

## Account and flag

`module.flow` is off by default and on for the tenants listed in the platform's `infra/k8s/platform/flags/modules.flagd.json` (tuche `p4tdpl32` and demo `sv8r61ws` since 2026-11-14). Run it on the demo session, which may use the lab (its routes are not `/api/`, so the read-only viewer can capture and query):

```bash
OOP_ACCOUNT=demo ./run.sh flow
FLOW_OFF_CHECK=0 OOP_ACCOUNT=demo ./run.sh flow   # without the flag-off check
```

With an account the flag does not target, the suite checks that `/flow-lab/` answers 404 and skips the rest.

The flag-off check signs in a **temporary account** (public queue, expires by itself, 20 per IP per hour): nothing to clean up.

## What it does not create

Nothing persistent: the lab is a shared instance without accounts, fed by its own generator (20 synthetic services, `prod` and `staging`). Captures and query results live in the lab's memory.

## Screenshots

`results/flow-lab/`: the canvas, the SQL output and the panel view at 1440 and 390 px, and the flag-off page.
