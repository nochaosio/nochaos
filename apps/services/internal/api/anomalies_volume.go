package api

import (
	"context"
	"fmt"
	"sort"
	"strconv"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/anomaly"
	"github.com/nochaosio/nochaos/apps/services/internal/envs"
	"github.com/nochaosio/nochaos/apps/services/internal/redq"
)

// Telemetry volume per service: spans of every kind plus log records, in
// three windows (the last 15 minutes, the hour before them, the day before
// them). Two findings the RED detector cannot make:
//   - stopped: a service that sent at least volumeStopMinRate a minute in the
//     hour before and nothing in the last 15 minutes (it went silent; a
//     service that only sends logs, or only client spans, counts too);
//   - spike: the last 15 minutes at volumeSpikeFactor times the day's mean
//     per minute or more, above volumeSpikeMinRate.
// Counts, not samples of a model: the same numbers a user can check in the
// explorers.

const (
	volumeRecent       = 15 * time.Minute
	volumeHour         = time.Hour
	volumeDay          = 24 * time.Hour
	volumeStopMinRate  = 1.0 // records a minute before, to call it stopped
	volumeSpikeFactor  = 5.0
	volumeSpikeMinRate = 10.0 // records a minute now, to call it a spike
)

// volumeCounts is records per service in each window.
type volumeCounts struct {
	recent, hour, day map[string]float64
	// seen is the minutes, within the day window, since the service first
	// sent anything: the day's mean is over the time it existed, not 24 h
	// (a service born 3 hours ago is not 8x above a 24-hour average).
	seen map[string]float64
}

func newVolumeCounts() volumeCounts {
	return volumeCounts{recent: map[string]float64{}, hour: map[string]float64{}, day: map[string]float64{}, seen: map[string]float64{}}
}

// volumeMinHistory is how long a service must have existed before a spike
// is judged.
const volumeMinHistory = time.Hour

// judgeVolume turns the counts into rows (stopped and spike first).
func judgeVolume(c volumeCounts) []anomalyRow {
	rows := []anomalyRow{}
	names := map[string]bool{}
	for _, m := range []map[string]float64{c.recent, c.hour, c.day} {
		for n := range m {
			names[n] = true
		}
	}
	recentMin, hourMin, dayMin := volumeRecent.Minutes(), volumeHour.Minutes(), (volumeDay - volumeRecent).Minutes()
	for n := range names {
		lived := dayMin
		if m, ok := c.seen[n]; ok && m > 0 && m < dayMin {
			lived = m
		}
		hourLived := min(hourMin, lived)
		now, hour, day := c.recent[n]/recentMin, c.hour[n]/max(hourLived, 1), c.day[n]/max(lived, 1)
		v := anomaly.Verdict{Current: now, Baseline: day, Points: 1}
		kind := ""
		switch {
		case c.recent[n] == 0 && hour >= volumeStopMinRate:
			kind, v.Direction, v.Baseline = "stopped", "down", hour
			v.Score = -hour
		case day > 0 && lived >= volumeMinHistory.Minutes() && now >= volumeSpikeMinRate && now >= volumeSpikeFactor*day:
			kind, v.Direction = "spike", "up"
			v.Score = now / day
		case day == 0 && hour == 0 && now >= volumeSpikeMinRate:
			// new in the last 15 minutes with real volume: not judged (no
			// history), the RED detector's learning state covers it
		}
		v.Anomalous = kind != ""
		rows = append(rows, anomalyRow{Service: n, Signal: "telemetry", Label: "Telemetry volume", Unit: "records/min", Verdict: v, Kind: kind, Points: [][2]float64{}})
	}
	sort.SliceStable(rows, func(i, j int) bool {
		if rows[i].Verdict.Anomalous != rows[j].Verdict.Anomalous {
			return rows[i].Verdict.Anomalous
		}
		return rows[i].Service < rows[j].Service
	})
	return rows
}

// telemetryVolume counts spans (metrics store) and log records (logs store)
// per service in the three windows. A store that is down is an error: a
// silent store must never read as every service having stopped.
func (s *Server) telemetryVolume(ctx context.Context, tenant string, envList []string, now time.Time) (volumeCounts, error) {
	c := newVolumeCounts()
	sel := "{" + trimComma(envSel(envList)) + "}"
	if sel == "{}" {
		sel = ""
	}
	win := func(w, off time.Duration) string {
		q := fmt.Sprintf("sum by (service_name) (sum_over_time(%s%s[%ds]", redq.Calls, sel, int(w.Seconds()))
		if off > 0 {
			q += fmt.Sprintf(" offset %ds", int(off.Seconds()))
		}
		return q + "))"
	}
	jobs := []queryJob{
		{name: "recent", q: win(volumeRecent, 0)},
		{name: "hour", q: win(volumeHour, volumeRecent)},
		{name: "day", q: win(volumeDay-volumeRecent, volumeRecent)},
	}
	jobs = append(jobs, queryJob{name: "first", q: fmt.Sprintf("min by (service_name) (min_over_time(timestamp(%s%s)[%ds:5m]))", redq.Calls, sel, int(volumeDay.Seconds()))})
	res, err := s.runAll(ctx, tenant, jobs, now, 0, 0)
	if err != nil {
		return c, fmt.Errorf("metrics backend: %w", err)
	}
	for name, target := range map[string]map[string]float64{"recent": c.recent, "hour": c.hour, "day": c.day} {
		for _, smp := range res[name] {
			if svc := smp.Metric[lService]; svc != "" {
				target[svc] += sampleValue(smp.Value)
			}
		}
	}
	dayStart := now.Add(-volumeDay)
	seenAt := func(svc string, t time.Time) {
		if t.Before(dayStart) {
			t = dayStart
		}
		m := now.Add(-volumeRecent).Sub(t).Minutes()
		if old, ok := c.seen[svc]; !ok || m > old {
			c.seen[svc] = max(m, 0)
		}
	}
	for _, smp := range res["first"] {
		if svc := smp.Metric[lService]; svc != "" {
			seenAt(svc, time.Unix(int64(sampleValue(smp.Value)), 0))
		}
	}
	filter := envs.LogsQLFilter("deployment.environment.name", envList)
	if filter == "" {
		filter = "*"
	}
	for _, w := range []struct {
		target     map[string]float64
		start, end time.Time
		first      bool // also when each service first sent (the day window)
	}{
		{c.recent, now.Add(-volumeRecent), now, false},
		{c.hour, now.Add(-volumeRecent - volumeHour), now.Add(-volumeRecent), false},
		{c.day, now.Add(-volumeDay), now.Add(-volumeRecent), true},
	} {
		q := filter + " | stats by (service.name) count() as n"
		if w.first {
			q += ", min(_time) as first"
		}
		rows, err := s.logsSelect(ctx, tenant, q, w.start, w.end, 5000)
		if err != nil {
			return c, fmt.Errorf("logs backend: %w", err)
		}
		for _, r := range rows {
			if svc := r["service.name"]; svc != "" {
				n, _ := strconv.ParseFloat(r["n"], 64)
				w.target[svc] += n
				if f, err := time.Parse(time.RFC3339Nano, r["first"]); err == nil {
					seenAt(svc, f)
				}
			}
		}
	}
	return c, nil
}

func trimComma(s string) string {
	if len(s) > 0 && s[0] == ',' {
		return s[1:]
	}
	return s
}
