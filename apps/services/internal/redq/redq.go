// Package redq builds the MetricsQL that turns spanmetrics into the RED
// numbers the portal shows and the alerts evaluate. One place, so every
// screen and every alert computes a number the same way.
//
// The rules behind each query, and why, are in
// docs/red-semantics.md#how-this-platform-computes-red.
package redq

import (
	"fmt"
	"strings"
	"time"
)

const (
	Calls       = "oop_red_calls_total"
	Duration    = "oop_red_duration_milliseconds"
	ServerSel   = `span_kind=~"SPAN_KIND_SERVER|SPAN_KIND_CONSUMER"`
	ErrorSel    = `status_code="STATUS_CODE_ERROR"`
	NotErrorSel = `status_code!="STATUS_CODE_ERROR"`
	// ApdexT is the Apdex threshold in milliseconds; tolerating ends at 4T.
	ApdexT = 500
	// Resolution is the interval of the stored samples: the tenant
	// VictoriaMetrics' -dedup.minScrapeInterval and the spanmetrics flush.
	Resolution = 60 * time.Second
)

// Q is one aggregation: group by `By` (comma-separated labels, may be empty)
// over the selector Sel, a lookbehind Window and an optional Offset.
type Q struct {
	By     string
	Sel    string
	Window time.Duration
	Offset time.Duration
}

func dur(d time.Duration) string { return fmt.Sprintf("%ds", int(d.Seconds())) }

func (q Q) rng() string {
	s := "[" + dur(q.Window) + "]"
	if q.Offset > 0 {
		s += " offset " + dur(q.Offset)
	}
	return s
}

func (q Q) with(extra string) Q {
	if extra != "" {
		q.Sel += "," + extra
	}
	return q
}

func sumBy(by, inner string) string {
	if strings.TrimSpace(by) == "" {
		return "sum(" + inner + ")"
	}
	return "sum by (" + by + ") (" + inner + ")"
}

func join(by, extra string) string {
	if strings.TrimSpace(by) == "" {
		return extra
	}
	return extra + ", " + by
}

// Count is the number of calls in the window.
func (q Q) Count() string {
	return sumBy(q.By, fmt.Sprintf("sum_over_time(%s{%s}%s)", Calls, q.Sel, q.rng()))
}

// Rate is calls per second averaged over the whole window.
func (q Q) Rate() string {
	return fmt.Sprintf("%s / %d", q.Count(), int(q.Window.Seconds()))
}

// Errors is the number of errored calls in the window.
func (q Q) Errors() string { return q.with(ErrorSel).Count() }

// ErrorRatio is errors / calls of the same window, 0 (not "no data") when a
// group has calls but no errors.
func (q Q) ErrorRatio() string {
	all := q.Count()
	return fmt.Sprintf("(%s or %s * 0) / %s", q.Errors(), all, all)
}

// buckets merges the duration histogram buckets of every series in a group.
func (q Q) buckets() string {
	return sumBy(join(q.By, "le, vmrange"), fmt.Sprintf("sum_over_time(%s_bucket{%s}%s)", Duration, q.Sel, q.rng()))
}

// Quantile is the p-quantile (0..1) of the duration in milliseconds.
func (q Q) Quantile(p float64) string {
	return fmt.Sprintf("histogram_quantile(%g, %s)", p, q.buckets())
}

// durationCount is the number of observations in the duration histogram.
func (q Q) durationCount() string {
	return sumBy(q.By, fmt.Sprintf("sum_over_time(%s_count{%s}%s)", Duration, q.Sel, q.rng()))
}

// share is the fraction of observations <= le ms. No fallback: a missing
// value is shown as missing, never replaced by an estimate.
func (q Q) share(le int) string {
	return fmt.Sprintf("histogram_share(%d, %s)", le, q.buckets())
}

// Apdex is (satisfied + tolerating/2) / total with T = ApdexT ms; errors
// are frustrated. histogram_share interpolates inside the bucket holding the
// threshold, which is exact when T and 4T are bucket bounds.
func (q Q) Apdex() string {
	ok := q.with(NotErrorSel)
	n := ok.durationCount()
	total := q.durationCount()
	sat := fmt.Sprintf("%s * %s", ok.share(ApdexT), n)
	tol := fmt.Sprintf("(%s - %s) * %s", ok.share(4*ApdexT), ok.share(ApdexT), n)
	return fmt.Sprintf("((%s + %s / 2) or %s * 0) / %s", sat, tol, total, total)
}

// Buckets is the merged histogram for a latency distribution chart.
func (q Q) Buckets() string { return q.buckets() }
