package main

import (
	"testing"

	"github.com/nochaosio/nochaos/apps/services/internal/alerts"
	"github.com/nochaosio/nochaos/apps/services/internal/features"
)

func TestRuleEnabled(t *testing.T) {
	kinds := []alerts.Kind{alerts.KindAPM, alerts.KindMetrics, alerts.KindLogs, alerts.KindEvents, alerts.KindRUM, alerts.KindHeartbeat, alerts.KindProbe, alerts.KindLLM, alerts.KindSLO}
	all := features.AllOn()
	for _, k := range kinds {
		if !ruleEnabled(all, k) {
			t.Errorf("%s off with every module on", k)
		}
	}
	// Alerts off: nothing runs.
	noAlerts := features.AllOn()
	noAlerts[features.Alerts] = false
	for _, k := range kinds {
		if ruleEnabled(noAlerts, k) {
			t.Errorf("%s runs with alerts off", k)
		}
	}
	// The kind's own module off: only that kind stops.
	for k, m := range kindModule {
		set := features.AllOn()
		set[m] = false
		for _, other := range kinds {
			if got, want := ruleEnabled(set, other), other != k; got != want {
				t.Errorf("%s off: kind %s enabled=%v, want %v", m, other, got, want)
			}
		}
	}
	// Only alerts on: heartbeats still run.
	only := features.Set{}
	for _, m := range features.All {
		only[m] = m == features.Alerts
	}
	if !ruleEnabled(only, alerts.KindHeartbeat) || ruleEnabled(only, alerts.KindAPM) {
		t.Error("only alerts on: heartbeats run, apm rules do not")
	}
}
