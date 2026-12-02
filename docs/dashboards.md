# Native dashboards

The portal's **Dashboards** section (its own entry in the menu) lists the
account's native dashboards and the provisioned Grafana ones. The list shows
cards with a mini map of each board's layout (or a table, toggle on the
right), favorites first (the star, per person), a search over names,
descriptions, tags and sources, tag chips to filter, and a sort by recently
updated, name or panel count. **New dashboard** creates an empty board and
opens it in edit mode with suggestions from the account's own data (RED
metrics, host CPU, logs by level, spans, events) one click away.

A native dashboard is a set of panels on a **24-column grid**, grouped in
optional collapsible **rows** (sections). Each panel has up to five queries
(A to E) over the selected time range and environment, an optional formula
between them, a visualization and its options:

| Source | Language | Runs through |
| --- | --- | --- |
| Metrics | PromQL / MetricsQL, or the query builder | `GET /api/query/metrics` (the native metrics explorer's proxy) |
| Logs | the simple query language below, or its builder | `POST /api/query/oql`, compiled to LogsQL for the tenant VictoriaLogs |
| Spans | the simple query language below, or its builder | `POST /api/query/oql`, compiled to LogsQL for the tenant VictoriaTraces (module apm) |
| Events | the simple query language below, or its builder | `POST /api/query/oql`, compiled to ClickHouse SQL over `oop.events` (read-only user) |
| Text | markdown | nothing: notes, owners, runbook links next to the charts |

### View and edit modes

A board opens in view mode. **Edit** (member and above) starts a draft:
panels move by dragging their header and resize from their bottom-right
corner, the others make room and float up to fill gaps; **Add** offers a
panel, a text, a row or a pasted panel. Nothing is stored until **Save**
(`Ctrl/Cmd+S`); **Discard** drops the draft, an "Unsaved" mark shows
pending changes and the browser asks before leaving with them. Phones (and
any grid narrower than 720 px) stack the panels in reading order.

Panel menu: View full screen (`v`), Edit (`e`), Duplicate, Copy panel JSON
(pasted with Add, Paste panel, on this or another board), Move to a row,
Remove. `e` and `v` act on the panel under the mouse, `a` adds a panel in
edit mode, `Esc` closes the editor or the full-screen panel.

Interactions in view mode: drag across a time chart to zoom the whole
dashboard to that window (`?from=&to=` in the URL, a chip shows it), double
click a chart to zoom out; click a legend entry to isolate a series,
`Ctrl/Cmd+click` to add or remove one; with the shared crosshair setting,
hovering one chart shows the same moment on all of them (optionally with
their tooltips). The refresh picker sets auto refresh for the session.

Dashboard settings (side drawer): name, description, tags, default time
range (applied when a link does not choose one), auto refresh (default every
minute), shared crosshair (off, crosshair, crosshair and tooltip), variables
(module templates) and the version history: every save keeps the previous
content (the last 30), any version can be restored and the restore is itself
a new version. **Clone** copies a board; TV mode and JSON export are in the
same menu (module templates).

### Panel editor

A full-screen editor: the live preview on top (with the time and
environment pickers), the queries under it, and the visualization and its
options on the side (tabs Query, Visualization and Options on narrow
screens). **Apply** hands the panel back to the draft; **Discard** or `Esc`
leaves it unchanged. The title is suggested from the query.

- Metrics builder: a searchable metric picker (the account's metric names),
  label filters (`=`, `!=`, `=~`, `!~` with the label's values), a function
  (rate, increase, sum, average or max over time, with a window), an
  aggregation (sum, avg, max, min, count, or p50/p90/p95/p99 through
  `histogram_quantile` over `le` and `vmrange`) and `by` labels. Counters
  get `rate` and histograms `p95` by default; the legend follows the `by`
  labels.
- Logs, spans and events builder: aggregations with a field and a name,
  `WHERE` conditions joined by `AND`, up to two `BY` fields, time series with
  automatic or fixed buckets, or a `LIMIT` for tables.
- **Code** switches to the raw text at any time; **Builder** comes back when
  the text is one the builder can show (`lib/promql.js`, `lib/oqlbuild.js`).
- Several queries (A to E) and a **formula** such as `A / B * 100`: series
  are paired by name, a query with a single series applies to every series
  of the other, points are paired by time (`lib/formula.js`, computed in
  the browser). Hidden queries (the eye) feed the formula without being
  drawn.

### Visualizations and options

| Visualization | `viz` | What it shows |
| --- | --- | --- |
| Time series | `line` | lines over time, optionally stacked, with points |
| Area | `area` | stacked filled areas over time |
| Bars over time | `stacked` | stacked bars per time bucket |
| Stat | `number` | a big number sized to the panel, with an optional background sparkline, change against the previous period (better up or down) and the threshold color on the value or the background |
| Gauge | `gauge` | a value between min and max, threshold bands on the rim |
| Top list | `bar` | horizontal bars per group, colored by thresholds or the palette |
| Pie | `pie` | up to 8 slices and Other; `options.donut` draws a donut with the total |
| Table | `table` | sortable columns, cells colored by thresholds (text or background) |
| Heatmap | `heatmap` | series as rows over time by intensity; histogram buckets (`le`, also cumulative, or `vmrange`) ordered by their bound |
| Logs | `list` | raw rows of logs, spans or events, newest first |
| Funnel | `funnel` | the steps of a `funnel()` query (module analytics) |
| Text | `text` | markdown |

Options of every data panel: unit (none, short, percent 0-100, percent
0.0-1.0, ns, µs, ms, s, bytes, bytes/s, bits/s, requests/s, operations/s,
currency with a symbol, custom suffix), decimals, min and max (gauge scale and
chart axis), the text shown with no value, up to 5 thresholds (`ok`, `warn`,
`crit`, `info` or a palette color `c1` to `c8`) that color values and draw
dashed lines on charts, and series overrides by name (alias, color). Charts
take a legend mode (list, table, hidden), placement (bottom, right) and values
(last, mean, max, min, total). Stats, gauges and series reduced to a table
take a reducer (last, mean, max, min, total, first).

Every color comes from the theme tokens (`--c1` to `--c8`, `--ok`, `--warn`,
`--error`, `--info`), so boards follow the Omarchy theme, light or dark.

## The simple query language (OQL)

Close to New Relic's NRQL, for people who do not want to learn LogsQL or SQL:

```text
column(s) FROM logs|spans|events [WHERE ...] [BY field, field] [TIMESERIES [5m]] [LIMIT n]
field(s) FROM logs|spans|events [WHERE ...] [LIMIT n]
```

A column is an aggregation, or arithmetic over aggregations. Naming fields
instead (or `*`) lists the newest matching rows.

| Part | Syntax |
| --- | --- |
| Aggregations | `count()`, `sum(f)`, `avg(f)`, `min(f)`, `max(f)`, `uniq(f)`, `p50(f)`, `p75(f)`, `p90(f)`, `p95(f)`, `p99(f)`, each with an optional `AS name` (up to 4) |
| Conditions | `=` `!=` `>` `>=` `<` `<=`, `~ 'contains'`, `!~ 'does not contain'`, `IN ('a', 'b')`, `NOT IN (...)` |
| Logic | `AND`, `OR`, `NOT`, parentheses |
| Group | `BY` (or `FACET`) up to 2 fields; without `TIMESERIES` the answer is a table sorted by the first aggregation (`LIMIT`, default 100) |
| Time series | `TIMESERIES` (about 60 points over the range) or `TIMESERIES 5m` (1m to 1d, at most 1440 buckets) |
| Math | `+ - * /` and parentheses between aggregations and numbers: `sum(amount) / count() AS ticket`, `100 * count() / uniq(user_id)`; division by zero leaves the cell empty; up to 8 aggregations in all |
| Rate | `rate(agg, 1 minute)`: the aggregation per second, minute, hour or day of each bucket (of the range for a table) |
| Rows | `message, service FROM logs`, `* FROM spans`: newest first, `LIMIT` up to 1000 (default 100), no `BY`/`TIMESERIES`; `*` is service, level, message for logs; service, name, duration, error, trace_id for spans; type, env, body for events |
| Logs fields | `service` (service.name), `level` (set by the pipeline from severity_text or severity_number; `=`, `!=` and `IN` ignore case and `warn` equals `warning`), `message` (`_msg`), `env` (deployment.environment.name) and any field of the log as stored |
| Span fields | `service`, `env`, `name` (operation), `duration` in milliseconds (conditions and aggregations), `error = true/false`, `status` (`'ok'`, `'error'`, `'unset'`), `kind` (`'server'`, `'client'`, `'internal'`, `'producer'`, `'consumer'`), `trace_id`, `span_id`, any span attribute by its name (`http.route`, `db.system`) and `resource.<key>` for resource attributes |
| Event fields | `type` (event_type), `env` (environment) and any path of the event body (`amount`, `country`, `user.plan`) |

`SELECT` is optional, keywords are case-insensitive, and a trailing `;` is
ignored. Examples:

```text
count() FROM logs WHERE level = 'error' BY service TIMESERIES
count() FROM logs WHERE message ~ 'timeout' AND NOT env = 'staging'
sum(amount) AS revenue, count() AS orders FROM events WHERE type = 'checkout.completed' BY country LIMIT 10
p95(amount) FROM events WHERE type = 'checkout.completed' TIMESERIES 1h
p95(duration) FROM spans WHERE kind = 'server' BY service TIMESERIES
rate(count(), 1 minute) AS rpm FROM spans WHERE error = true BY service TIMESERIES 5m
sum(amount) / count() AS ticket FROM events WHERE type = 'checkout.completed' BY country
service, name, duration, trace_id FROM spans WHERE duration > 1000 LIMIT 50
```

Spans are read from VictoriaTraces with the same LogsQL as logs: only rows
with a `span_id` (the store also keeps trace index rows), and
`duration / 1000000` as `duration_ms`, so people write milliseconds. The
arithmetic of a column never reaches the store: each aggregation is a plain
column of the generated LogsQL or SQL, and the API computes the expression on
the rows it gets back. The query endpoint answers 400 when the module of the
source (logs, events, apm for spans) is off for the account.

Code: `apps/services/internal/oql` (parser and both compilers, layer 0, no
dependencies). Safety: field names are checked against a strict pattern;
LogsQL receives quoted, escaped literals; ClickHouse receives every value as
a bound query parameter (`{p0:String}`), never in the SQL text, and runs as
the read-only user with the same 10 s limit as the event explorer. A query
answers `{kind: timeseries|table, columns, series, rows, compiled}`;
`compiled` shows the generated LogsQL or SQL.

## Variables, templates, TV mode (module templates)

A dashboard may carry up to 8 `variables`: `{name, label, kind: custom|query,
values, source, query, field, default, include_all}`. A panel query says
`$name` or `${name}` and the portal puts the chosen value there (quoted values
are escaped). "All" becomes `.*` in PromQL (write `label=~"$name"`) and `*`
in the query language, where `field = '*'` keeps every row. `$__range` is the
time range for PromQL selectors. The choice lives in the URL as
`?var-name=value`. Query variables take their values from
`POST /api/dashboard-tools/variable-values` (a PromQL label, or the `BY`
field of a logs or events query). Without the module, variables stay stored
and unseen.

`GET /api/dashboard-tools/templates` lists the gallery
(`gap_templates_gallery.go`, every panel checked by a test),
`POST /api/dashboard-tools/templates/{id}/install` creates a dashboard from
one, `GET /api/dashboard-tools/export/{id}` and
`POST /api/dashboard-tools/import` move a board as JSON
(`nochaos_dashboard: 1`). TV mode is `?tv=1`: full screen, 30 s refresh.

## Analytics functions (module analytics)

```text
percentage(count(), WHERE level = 'error') FROM logs BY service
filter(sum(amount), WHERE source = 'mobile') AS mobile FROM events
count() FROM events WHERE type = 'checkout.completed' TIMESERIES COMPARE WITH 1 day AGO
funnel(user_id, WHERE type = 'page.view' AS 'Visit', WHERE type = 'checkout.completed' AS 'Buy') FROM events
```

`funnel()` is alone in its query, reads events and answers
`{kind: funnel, rows: [{step, count, of_first, of_prev}]}`; panels show it
with the `funnel` visualization. `COMPARE WITH` (1 minute to 30 days) runs the
query a second time over the shifted range. The API refuses these while the
module is off.

## API

| Route | Role | What |
| --- | --- | --- |
| `GET /api/dashboards?q=` | viewer | list with panel count, sources, `starred`, `created_by`, `created_at`, `rows` (count) and `thumb` (the panels' `{x, y, w, h, viz, row}` for the mini map); `q` filters title, description and tags |
| `POST /api/dashboards` | member | create `{title, description, tags, panels, rows, settings}` (409 on a repeated title; at most 200 per account) |
| `GET/PUT/DELETE /api/dashboards/{id}` | viewer / member / member | read, replace (a new version), delete |
| `PUT/DELETE /api/dashboards/{id}/star` | any | star or unstar for the signed-in person (204) |
| `GET /api/dashboards/{id}/versions` | viewer | `[{version, title, panels, created_by, created_at, current}]`, newest first |
| `GET /api/dashboards/{id}/versions/{version}` | viewer | the board as it was |
| `POST /api/dashboards/{id}/versions/{version}/restore` | member | saves that content as a new version (audited) |
| `POST /api/query/oql` | viewer | run one logs, spans or events query `{query, range, env, from?, to?}` (read-only, queued like the other heavy queries) |

`GET /api/query/metrics` and `POST /api/query/oql` also take an absolute
window `from` and `to` (unix seconds; at least 60 s, at most 30 days and the
plan retention) used by the zoom and by the stat's previous period; the
answer echoes them, so the portal knows the window was applied.

A dashboard is `{id, title, description, tags, panels, variables, rows?:
[{id, title, collapsed?}], settings?: {crosshair?: off|crosshair|tooltip,
time_range?: 15m..30d, refresh?: off|10s|30s|1m|5m|15m|1h}, created_by,
created_at, updated_at, version, starred}`; at most 50 panels and 20 rows.

A panel is:

```text
{id, title, source: metrics|logs|spans|events|text, query, legend,
 viz: line|area|stacked|bar|number|gauge|pie|table|heatmap|list|funnel|text,
 width: 1 (half)|2 (full)|3 (third),          old field, derived from layout
 layout?: {x 0-23, y, w 1-24, h 2-40},         24 columns, rows of 30 px, within its row
 row?: "<row id>",                             "" or absent: the top section
 queries?: [{ref: A-E, query, legend?, hidden?}],   query/legend mirror A
 formula?: "A / B * 100", formula_legend?,
 unit?, unit_suffix?, decimals? 0-6, no_value?, min?, max?,
 thresholds?: [{value, color: ok|warn|crit|info|c1..c8}],
 options?: {reducer?, sparkline?, delta?, better?: up|down,
            color_mode?: value|background|none, donut?, points?, stacked?,
            legend?: {mode?: list|table|hidden, placement?: bottom|right,
                      values?: [last|avg|max|min|sum]}},
 overrides?: [{match: "series name", color?, alias?}],
 text?}
```

Every new field is optional: a board saved before the grid (only `width`)
still loads, and its layout is packed on read the same way by the API
(`packLegacy`, `internal/api/dashboards_layout.go`) and the portal
(`lib/grid.js`): panels left to right, a half is 12 columns, a third 8, full
24, each line as tall as its tallest panel (stat 4 rows, gauge 6, text 5,
others 8). A save writes the layouts and keeps `width` in step for older
readers. A list of rows goes with `list` or `table`; a text panel keeps only
its markdown (`text`, up to 8000 characters, links only to http and https).
Saving parses every logs, spans and events query (each of `queries` too), so
a broken panel is refused with the position of the error. Tables
`dashboards` (migrations 040 and 045: `layout` holds rows and settings,
`version`, `updated_by`), `dashboard_stars` and `dashboard_versions` (the
last 30 saves), all deleted with the account. The routes are core (no module
flag): a dashboard mixes every signal.

## Tests

`internal/oql` unit tests (grammar, errors, both compilers, every value
bound), `internal/api/dashboards_test.go` (validation, result shaping, demo
boards valid), `dashboards_layout_test.go` (legacy packing, new fields,
limits, absolute windows), `dashboards_integration_test.go` (CRUD, search,
isolation between accounts, demo read-only but able to query, stars,
versions and restore), portal `src/lib/boards.test.js`,
`src/lib/boards-freedom.test.js`, `grid.test.js` (packing, compaction,
move, resize), `promql.test.js` and `oqlbuild.test.js` (builders and their
round trip), `formula.test.js`, `units.test.js`, `panels.test.js`,
`internal/oql/freedom_test.go`, `internal/api/dashboards_freedom_test.go`,
the browser check `tests/dashboards-freedom-ui.mjs` (every panel kind on
make dev, 21 checks) and the e2e suite `e2e/suites/dashboards`.

Code: `apps/portal/src/components/dashboards/` (list, view, grid, panel,
visualizations, chart, editor, query builders, settings) and the pure
helpers in `apps/portal/src/lib/` (`grid.js`, `panels.js`, `promql.js`,
`oqlbuild.js`, `formula.js`, `units.js`).
