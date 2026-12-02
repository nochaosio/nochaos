package api

import "github.com/nochaosio/nochaos/apps/services/internal/features"

// Helpers of the ready-made boards (templates): a line of stat
// tiles on top, then charts and tables on the 24-column grid.

// at is a place on the grid of a section.
func gridAt(x, y, w, h int) *PanelLayout { return &PanelLayout{X: x, Y: y, W: w, H: h} }

// stat are the options of a stat tile: a sparkline and the change against
// the previous period, good when it goes in the direction better.
func statTile(reducer, better string) *PanelOptions {
	return &PanelOptions{Reducer: reducer, Sparkline: true, Delta: true, Better: better}
}

// tableLegend draws the legend as a table with the last and highest values.
func tableLegend(placement string) *PanelOptions {
	return &PanelOptions{Legend: &LegendOptions{Mode: "table", Placement: placement, Values: []string{"last", "max"}}}
}

func places(n int) *int { return &n }

func floatPtr(f float64) *float64 { return &f }

// ratioThresholds color a share of errors: warn from 1 %, crit from 5 %.
func ratioThresholds() []Threshold {
	return []Threshold{{Value: 0.01, Color: "warn"}, {Value: 0.05, Color: "crit"}}
}

// usageThresholds color a used share of a resource: warn from 80 %, crit from 90 %.
func usageThresholds() []Threshold {
	return []Threshold{{Value: 0.8, Color: "warn"}, {Value: 0.9, Color: "crit"}}
}

// ratio is a panel of two hidden queries and their ratio A / B.
func ratioQueries(errors, total, legend string) ([]PanelQuery, string, string) {
	return []PanelQuery{{Ref: "A", Query: errors, Legend: "errors", Hidden: true}, {Ref: "B", Query: total, Legend: "total", Hidden: true}}, "A / B", legend
}

// dashboardTemplates is the gallery of the templates module: ready-made
// dashboards with variables, installed as an ordinary native dashboard the
// account then owns. Every query is checked by TestDashboardTemplatesValid.
func dashboardTemplates() []dashboardTemplate {
	const srv = `span_kind=~"SPAN_KIND_SERVER|SPAN_KIND_CONSUMER"`
	svc := srv + `,service_name=~"$service",deployment_environment_name=~"$env"`
	serviceVar := Variable{Name: "service", Label: "Service", Kind: "query", Source: "metrics", Field: "service_name",
		Query: "count by (service_name) (oop_red_calls_total{" + srv + "})", IncludeAll: true, Default: "*"}
	envVar := Variable{Name: "env", Label: "Environment", Kind: "query", Source: "metrics", Field: "deployment_environment_name",
		Query: "count by (deployment_environment_name) (oop_red_calls_total)", IncludeAll: true, Default: "*"}

	redErrQ, redErrF, redErrL := ratioQueries("sum(sum_over_time(oop_red_calls_total{"+svc+`,status_code="STATUS_CODE_ERROR"}[5m]))`,
		"sum(sum_over_time(oop_red_calls_total{"+svc+"}[5m]))", "error rate")
	logErrQ, logErrF, logErrL := ratioQueries("count() FROM logs WHERE service = '$service' AND level = 'error'",
		"count() FROM logs WHERE service = '$service'", "error share")
	payQ, payF, payL := ratioQueries("count() FROM events WHERE type = 'payment.failed' AND country = '$country'",
		"count() FROM events WHERE type IN ('payment.failed', 'checkout.completed') AND country = '$country'", "failure share")

	return []dashboardTemplate{
		{ID: "service-red", Category: "APM", Needs: []features.Module{features.Metrics, features.APM}, Board: Dashboard{
			Title:       "Service health (RED)",
			Description: "Rate, errors and duration of one service or all of them, picked with $service and $env.",
			Tags:        []string{"apm", "red", "template"},
			Variables:   []Variable{serviceVar, envVar},
			Settings:    &DashboardSettings{Crosshair: "tooltip", TimeRange: "1h"},
			Panels: []Panel{
				{ID: "rps", Title: "Requests per second", Source: "metrics", Viz: "number", Unit: "reqps", Decimals: places(1), Layout: gridAt(0, 0, 6, 4), Options: statTile("avg", "up"),
					Query: "sum(sum_over_time(oop_red_calls_total{" + svc + "}[5m])) / 300"},
				{ID: "err", Title: "Error rate", Source: "metrics", Viz: "number", Unit: "percentunit", Decimals: places(2), Layout: gridAt(6, 0, 6, 4), Options: statTile("last", "down"),
					Queries: redErrQ, Formula: redErrF, FormulaLegend: redErrL, Thresholds: ratioThresholds(), NoValue: "No errors"},
				{ID: "p95_now", Title: "Latency p95", Source: "metrics", Viz: "number", Unit: "ms", Decimals: places(0), Layout: gridAt(12, 0, 6, 4), Options: statTile("last", "down"),
					Query: "histogram_quantile(0.95, sum by (le, vmrange) (sum_over_time(oop_red_duration_milliseconds_bucket{" + svc + "}[5m])))"},
				{ID: "eps", Title: "Errors per second", Source: "metrics", Viz: "number", Unit: "reqps", Decimals: places(2), Layout: gridAt(18, 0, 6, 4), Options: statTile("avg", "down"),
					Query: "sum(sum_over_time(oop_red_calls_total{" + svc + `,status_code="STATUS_CODE_ERROR"}[5m])) / 300`, NoValue: "0"},
				{ID: "rps_ts", Title: "Throughput by service", Source: "metrics", Viz: "area", Unit: "reqps", Legend: "{{service_name}}", Layout: gridAt(0, 4, 24, 8),
					Options: &PanelOptions{Stacked: true, Legend: &LegendOptions{Mode: "table", Placement: "right", Values: []string{"last", "max"}}},
					Query:   "sum by (service_name) (sum_over_time(oop_red_calls_total{" + svc + "}[5m])) / 300"},
				{ID: "p95", Title: "Latency p95", Source: "metrics", Viz: "line", Unit: "ms", Legend: "{{service_name}}", Layout: gridAt(0, 12, 12, 8), Options: tableLegend("bottom"),
					Query: "histogram_quantile(0.95, sum by (service_name, le, vmrange) (sum_over_time(oop_red_duration_milliseconds_bucket{" + svc + "}[5m])))"},
				{ID: "errs", Title: "Errors by service", Source: "metrics", Viz: "line", Unit: "percentunit", Legend: "{{service_name}}", Layout: gridAt(12, 12, 12, 8),
					Options: tableLegend("bottom"), Thresholds: ratioThresholds(),
					Query: "sum by (service_name) (sum_over_time(oop_red_calls_total{" + svc + `,status_code="STATUS_CODE_ERROR"}[5m])) / sum by (service_name) (sum_over_time(oop_red_calls_total{` + svc + "}[5m]))"},
				{ID: "ops", Title: "Slowest operations (p95)", Source: "metrics", Viz: "table", Unit: "ms", Decimals: places(1), Legend: "{{service_name}} {{span_name}}", Layout: gridAt(0, 20, 24, 8),
					Thresholds: []Threshold{{Value: 500, Color: "warn"}, {Value: 1000, Color: "crit"}},
					Query:      "topk(10, histogram_quantile(0.95, sum by (service_name, span_name, le, vmrange) (sum_over_time(oop_red_duration_milliseconds_bucket{" + svc + "}[$__range]))))"},
			},
		}},
		{ID: "hosts", Category: "Infrastructure", Needs: []features.Module{features.Metrics, features.Infrastructure}, Board: Dashboard{
			Title:       "Hosts overview",
			Description: "CPU, memory, disk and load of the hosts, one at a time or all of them with $host.",
			Tags:        []string{"infrastructure", "hosts", "template"},
			Variables: []Variable{{Name: "host", Label: "Host", Kind: "query", Source: "metrics", Field: "host_name",
				Query: "count by (host_name) (system_cpu_utilization_ratio)", IncludeAll: true, Default: "*"}},
			Settings: &DashboardSettings{Crosshair: "crosshair"},
			Panels: []Panel{
				{ID: "cpu_now", Title: "CPU used", Source: "metrics", Viz: "number", Unit: "percentunit", Decimals: places(1), Layout: gridAt(0, 0, 6, 4), Options: statTile("last", "down"),
					Thresholds: usageThresholds(), Query: `1 - avg(system_cpu_utilization_ratio{state="idle",host_name=~"$host"})`},
				{ID: "mem_now", Title: "Memory used", Source: "metrics", Viz: "number", Unit: "percentunit", Decimals: places(1), Layout: gridAt(6, 0, 6, 4), Options: statTile("last", "down"),
					Thresholds: usageThresholds(), Query: `avg(sum by (host_name) (system_memory_utilization_ratio{state="used",host_name=~"$host"}))`},
				{ID: "fs_now", Title: "Fullest disk", Source: "metrics", Viz: "gauge", Unit: "percentunit", Decimals: places(0), Layout: gridAt(12, 0, 6, 4), Min: floatPtr(0), Max: floatPtr(1),
					Thresholds: usageThresholds(), Query: `max(system_filesystem_utilization_ratio{host_name=~"$host"})`},
				{ID: "load_now", Title: "Load average (1m)", Source: "metrics", Viz: "number", Decimals: places(2), Layout: gridAt(18, 0, 6, 4), Options: statTile("last", "down"),
					Query: `avg(system_cpu_load_average_1m_ratio{host_name=~"$host"})`},
				{ID: "cpu", Title: "CPU used", Source: "metrics", Viz: "line", Unit: "percentunit", Legend: "{{host_name}}", Layout: gridAt(0, 4, 12, 8), Options: tableLegend("bottom"),
					Thresholds: usageThresholds(), Max: floatPtr(1),
					Query: `1 - avg by (host_name) (system_cpu_utilization_ratio{state="idle",host_name=~"$host"})`},
				{ID: "mem", Title: "Memory used", Source: "metrics", Viz: "line", Unit: "percentunit", Legend: "{{host_name}}", Layout: gridAt(12, 4, 12, 8), Options: tableLegend("bottom"),
					Thresholds: usageThresholds(), Max: floatPtr(1),
					Query: `sum by (host_name) (system_memory_utilization_ratio{state="used",host_name=~"$host"})`},
				{ID: "fs", Title: "Disk used", Source: "metrics", Viz: "bar", Unit: "percentunit", Legend: "{{host_name}} {{mountpoint}}", Layout: gridAt(0, 12, 12, 8),
					Thresholds: usageThresholds(), Query: `max by (host_name, mountpoint) (system_filesystem_utilization_ratio{host_name=~"$host"})`},
				{ID: "load", Title: "Load average (1m)", Source: "metrics", Viz: "line", Decimals: places(2), Legend: "{{host_name}}", Layout: gridAt(12, 12, 12, 8), Options: tableLegend("bottom"),
					Query: `avg by (host_name) (system_cpu_load_average_1m_ratio{host_name=~"$host"})`},
			},
		}},
		{ID: "kubernetes", Category: "Infrastructure", Needs: []features.Module{features.Metrics, features.Infrastructure}, Board: Dashboard{
			Title:       "Kubernetes workloads",
			Description: "Pod CPU and memory, restarts and deployment health per namespace ($namespace).",
			Tags:        []string{"infrastructure", "kubernetes", "template"},
			Variables: []Variable{{Name: "namespace", Label: "Namespace", Kind: "query", Source: "metrics", Field: "k8s_namespace_name",
				Query: "count by (k8s_namespace_name) (k8s_pod_phase)", IncludeAll: true, Default: "*"}},
			Panels: []Panel{
				{ID: "cpu_now", Title: "CPU (cores)", Source: "metrics", Viz: "number", Decimals: places(2), Layout: gridAt(0, 0, 6, 4), Options: statTile("last", "down"),
					Query: `sum(k8s_pod_cpu_usage{k8s_namespace_name=~"$namespace"})`},
				{ID: "mem_now", Title: "Memory", Source: "metrics", Viz: "number", Unit: "bytes", Layout: gridAt(6, 0, 6, 4), Options: statTile("last", "down"),
					Query: `sum(k8s_pod_memory_working_set_bytes{k8s_namespace_name=~"$namespace"})`},
				{ID: "restarts_now", Title: "Container restarts", Source: "metrics", Viz: "number", Decimals: places(0), Layout: gridAt(12, 0, 6, 4), Options: statTile("last", "down"),
					Thresholds: []Threshold{{Value: 1, Color: "warn"}, {Value: 10, Color: "crit"}},
					Query:      `sum(k8s_container_restarts{k8s_namespace_name=~"$namespace"})`},
				{ID: "deploy_now", Title: "Deployments degraded", Source: "metrics", Viz: "number", Decimals: places(0), Layout: gridAt(18, 0, 6, 4),
					Options: &PanelOptions{ColorMode: "background"}, NoValue: "0", Thresholds: []Threshold{{Value: 0, Color: "ok"}, {Value: 1, Color: "crit"}},
					Query: `count(sum by (k8s_namespace_name, k8s_deployment_name) (k8s_deployment_desired{k8s_namespace_name=~"$namespace"}) - sum by (k8s_namespace_name, k8s_deployment_name) (k8s_deployment_available{k8s_namespace_name=~"$namespace"}) > 0)`},
				{ID: "cpu", Title: "Pod CPU (cores)", Source: "metrics", Viz: "area", Decimals: places(2), Legend: "{{k8s_pod_name}}", Layout: gridAt(0, 4, 24, 8),
					Options: &PanelOptions{Stacked: true, Legend: &LegendOptions{Mode: "table", Placement: "right", Values: []string{"last", "max"}}},
					Query:   `topk(10, sum by (k8s_pod_name) (k8s_pod_cpu_usage{k8s_namespace_name=~"$namespace"}))`},
				{ID: "mem", Title: "Pod memory", Source: "metrics", Viz: "line", Unit: "bytes", Legend: "{{k8s_pod_name}}", Layout: gridAt(0, 12, 12, 8), Options: tableLegend("bottom"),
					Query: `topk(10, sum by (k8s_pod_name) (k8s_pod_memory_working_set_bytes{k8s_namespace_name=~"$namespace"}))`},
				{ID: "restarts", Title: "Container restarts", Source: "metrics", Viz: "bar", Legend: "{{k8s_pod_name}}", Layout: gridAt(12, 12, 12, 8),
					Query: `topk(10, sum by (k8s_pod_name) (k8s_container_restarts{k8s_namespace_name=~"$namespace"}))`},
				{ID: "deploy", Title: "Deployments not fully available", Source: "metrics", Viz: "table", Legend: "{{k8s_namespace_name}} {{k8s_deployment_name}}", Layout: gridAt(0, 20, 24, 8),
					NoValue: "Every deployment is fully available", Thresholds: []Threshold{{Value: 1, Color: "crit"}},
					Query: `sum by (k8s_namespace_name, k8s_deployment_name) (k8s_deployment_desired{k8s_namespace_name=~"$namespace"}) - sum by (k8s_namespace_name, k8s_deployment_name) (k8s_deployment_available{k8s_namespace_name=~"$namespace"}) > 0`},
			},
		}},
		{ID: "logs", Category: "Logs", Needs: []features.Module{features.Logs}, Board: Dashboard{
			Title:       "Logs by service",
			Description: "Volume, levels and the noisiest messages of a service picked with $service.",
			Tags:        []string{"logs", "template"},
			Variables: []Variable{{Name: "service", Label: "Service", Kind: "query", Source: "logs", Query: "count() FROM logs BY service LIMIT 100",
				IncludeAll: true, Default: "*"}},
			Panels: []Panel{
				{ID: "total", Title: "Logs", Source: "logs", Viz: "number", Unit: "short", Layout: gridAt(0, 0, 6, 4), Options: statTile("sum", ""),
					Query: "count() FROM logs WHERE service = '$service'"},
				{ID: "errors", Title: "Error logs", Source: "logs", Viz: "number", Unit: "short", Layout: gridAt(6, 0, 6, 4), Options: statTile("sum", "down"), NoValue: "0",
					Query: "count() FROM logs WHERE service = '$service' AND level = 'error'"},
				{ID: "share", Title: "Error share", Source: "logs", Viz: "number", Unit: "percentunit", Decimals: places(2), Layout: gridAt(12, 0, 6, 4), Options: statTile("last", "down"),
					Queries: logErrQ, Formula: logErrF, FormulaLegend: logErrL, Thresholds: ratioThresholds()},
				{ID: "timeouts_now", Title: "Timeouts", Source: "logs", Viz: "number", Unit: "short", Layout: gridAt(18, 0, 6, 4), Options: statTile("sum", "down"), NoValue: "0",
					Query: "count() FROM logs WHERE service = '$service' AND message ~ 'timeout'"},
				{ID: "levels", Title: "Logs by level", Source: "logs", Viz: "area", Layout: gridAt(0, 4, 24, 8),
					Options:   &PanelOptions{Stacked: true, Legend: &LegendOptions{Mode: "table", Placement: "right", Values: []string{"last", "max"}}},
					Overrides: []SeriesOverride{{Match: "error", Color: "crit"}, {Match: "warn", Color: "warn"}, {Match: "info", Color: "info"}},
					Query:     "count() FROM logs WHERE service = '$service' BY level TIMESERIES"},
				{ID: "svc", Title: "Errors by service", Source: "logs", Viz: "bar", Layout: gridAt(0, 12, 12, 8),
					Query: "count() FROM logs WHERE service = '$service' AND level = 'error' BY service LIMIT 10"},
				{ID: "timeouts", Title: "Timeouts", Source: "logs", Viz: "line", Layout: gridAt(12, 12, 12, 8), Options: tableLegend("bottom"),
					Query: "count() FROM logs WHERE service = '$service' AND message ~ 'timeout' BY service TIMESERIES"},
				{ID: "heat", Title: "Log volume by service", Source: "logs", Viz: "heatmap", Layout: gridAt(0, 20, 24, 8),
					Query: "count() FROM logs WHERE service = '$service' BY service TIMESERIES"},
			},
		}},
		{ID: "business", Category: "Business", Needs: []features.Module{features.Events}, Board: Dashboard{
			Title:       "Business KPIs",
			Description: "Orders, revenue and failed payments from business events, per country with $country.",
			Tags:        []string{"events", "business", "template"},
			Variables: []Variable{{Name: "country", Label: "Country", Kind: "query", Source: "events", Query: "count() FROM events BY country LIMIT 50",
				IncludeAll: true, Default: "*"}},
			Rows:     []DashboardRow{{ID: "revenue", Title: "Revenue"}, {ID: "payments", Title: "Payments"}},
			Settings: &DashboardSettings{TimeRange: "24h", Crosshair: "tooltip"},
			Panels: []Panel{
				{ID: "orders", Title: "Orders", Source: "events", Viz: "number", Unit: "short", Layout: gridAt(0, 0, 6, 4), Options: statTile("sum", "up"),
					Query: "count() FROM events WHERE type = 'checkout.completed' AND country = '$country'"},
				{ID: "revenue", Title: "Revenue", Source: "events", Viz: "number", Unit: "currency", Decimals: places(0), Layout: gridAt(6, 0, 6, 4), Options: statTile("sum", "up"),
					Query: "sum(amount) FROM events WHERE type = 'checkout.completed' AND country = '$country'"},
				{ID: "aov", Title: "Average order value", Source: "events", Viz: "number", Unit: "currency", Decimals: places(2), Layout: gridAt(12, 0, 6, 4), Options: statTile("avg", "up"),
					Query: "avg(amount) FROM events WHERE type = 'checkout.completed' AND country = '$country'"},
				{ID: "failed_now", Title: "Failed payments", Source: "events", Viz: "number", Unit: "short", Layout: gridAt(18, 0, 6, 4), Options: statTile("sum", "down"), NoValue: "0",
					Query: "count() FROM events WHERE type = 'payment.failed' AND country = '$country'"},
				{ID: "rev_ts", Title: "Revenue over time", Source: "events", Viz: "area", Unit: "currency", Row: "revenue", Layout: gridAt(0, 0, 24, 8),
					Options: &PanelOptions{Stacked: true, Legend: &LegendOptions{Mode: "table", Placement: "right", Values: []string{"last", "max"}}},
					Query:   "sum(amount) FROM events WHERE type = 'checkout.completed' AND country = '$country' BY source TIMESERIES"},
				{ID: "ticket", Title: "Order value p95", Source: "events", Viz: "line", Unit: "currency", Decimals: places(2), Row: "revenue", Layout: gridAt(0, 8, 12, 8), Options: tableLegend("bottom"),
					Query: "p95(amount) FROM events WHERE type = 'checkout.completed' AND country = '$country' TIMESERIES"},
				{ID: "by_country", Title: "Revenue by country", Source: "events", Viz: "table", Unit: "currency", Decimals: places(0), Row: "revenue", Layout: gridAt(12, 8, 12, 8),
					Query: "sum(amount) AS revenue, count() AS orders FROM events WHERE type = 'checkout.completed' AND country = '$country' BY country LIMIT 10"},
				{ID: "failed", Title: "Failed payments by source", Source: "events", Viz: "pie", Row: "payments", Layout: gridAt(0, 0, 12, 8), Options: &PanelOptions{Donut: true},
					Query: "count() FROM events WHERE type = 'payment.failed' AND country = '$country' BY source"},
				{ID: "fail_share", Title: "Payment failure share", Source: "events", Viz: "gauge", Unit: "percentunit", Decimals: places(1), Row: "payments", Layout: gridAt(12, 0, 12, 8),
					Min: floatPtr(0), Max: floatPtr(0.2), Queries: payQ, Formula: payF, FormulaLegend: payL, Thresholds: ratioThresholds()},
			},
		}},
		{ID: "product-funnel", Category: "Business", Needs: []features.Module{features.Events, features.Analytics}, Board: Dashboard{
			Title:       "Product funnel",
			Description: "Visit to purchase conversion, payment failure share and orders against yesterday (funnel, percentage and COMPARE WITH).",
			Tags:        []string{"events", "funnel", "template"},
			Variables:   []Variable{{Name: "source", Label: "Channel", Kind: "custom", Values: []string{"web", "mobile"}, IncludeAll: true, Default: "*"}},
			Settings:    &DashboardSettings{TimeRange: "24h"},
			Panels: []Panel{
				{ID: "orders", Title: "Orders", Source: "events", Viz: "number", Unit: "short", Layout: gridAt(0, 0, 8, 4), Options: statTile("sum", "up"),
					Query: "count() FROM events WHERE type = 'checkout.completed' AND source = '$source'"},
				{ID: "conv", Title: "Checkout failure share", Source: "events", Viz: "number", Unit: "percent", Decimals: places(1), Layout: gridAt(8, 0, 8, 4), Options: statTile("last", "down"),
					Thresholds: []Threshold{{Value: 1, Color: "warn"}, {Value: 5, Color: "crit"}},
					Query:      "percentage(count(), WHERE type = 'payment.failed') FROM events WHERE type IN ('payment.failed', 'checkout.completed')"},
				{ID: "mobile_rev", Title: "Revenue from mobile", Source: "events", Viz: "number", Unit: "currency", Decimals: places(0), Layout: gridAt(16, 0, 8, 4), Options: statTile("sum", "up"),
					Query: "filter(sum(amount), WHERE source = 'mobile') AS mobile FROM events WHERE type = 'checkout.completed'"},
				{ID: "funnel", Title: "Visit to purchase", Source: "events", Viz: "funnel", Layout: gridAt(0, 4, 24, 9),
					Query: "funnel(user_id, WHERE type = 'page.view' AS 'Visited', WHERE type = 'cart.add' AS 'Added to cart', WHERE type = 'checkout.started' AS 'Started checkout', WHERE type = 'checkout.completed' AS 'Purchased') FROM events WHERE source = '$source'"},
				{ID: "orders_cmp", Title: "Orders against yesterday", Source: "events", Viz: "line", Layout: gridAt(0, 13, 12, 8), Options: tableLegend("bottom"),
					Query: "count() FROM events WHERE type = 'checkout.completed' AND source = '$source' TIMESERIES COMPARE WITH 1 day AGO"},
				{ID: "rev_country", Title: "Revenue by country against last week", Source: "events", Viz: "table", Unit: "currency", Decimals: places(0), Layout: gridAt(12, 13, 12, 8),
					Query: "sum(amount) AS revenue FROM events WHERE type = 'checkout.completed' BY country COMPARE WITH 1 week AGO LIMIT 10"},
			},
		}},
	}
}
