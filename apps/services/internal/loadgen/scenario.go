package loadgen

import (
	"fmt"
	"time"
)

// The demo scenario the stream analytics modules (deployments, failure
// patterns, schema changes, log patterns) need to show something real. Every
// rule is a pure function of the wall clock, so several loadgen replicas
// agree, and tests can pin the time.
//
//   - checkout ships a new version every hour: a canary from minute 10 that
//     ramps from 10% to 100% of traffic at minute 25. Odd hours ship a
//     regression (a slow tail on POST /checkout, and the deprecated
//     http.status_code attribute instead of http.response.status_code).
//   - catalog ships a neutral version every three hours at minute 40, all at
//     once (no canary: the comparison falls back to the pre-deploy baseline).
//   - during the payment incident (minutes 0-3 of every 20, see incident)
//     checkout retries failed payment calls (retry storm), and in its third
//     minute checkout's circuit breaker opens: payment is not called at all.

// baseVersions are the service.version of services that do not roll out.
var baseVersions = map[string]string{
	"frontend":     "2.3.1",
	"cart":         "1.8.0",
	"payment":      "3.1.4",
	"notification": "0.9.2",
}

const (
	rolloutStartMin = 10
	rolloutEndMin   = 25
)

// checkoutRollout returns the previous and current checkout versions and the
// share of traffic the current one serves at t.
func checkoutRollout(t time.Time) (prev, cur string, share float64) {
	h := t.Unix() / 3600
	prev, cur = fmt.Sprintf("1.%d.0", (h-1)%1000), fmt.Sprintf("1.%d.0", h%1000)
	m := float64(t.Minute()) + float64(t.Second())/60
	switch {
	case m < rolloutStartMin:
		return prev, cur, 0
	case m >= rolloutEndMin:
		return prev, cur, 1
	}
	return prev, cur, 0.1 + 0.9*(m-rolloutStartMin)/(rolloutEndMin-rolloutStartMin)
}

// regressed reports whether a checkout version ships the regression.
func regressed(version string) bool {
	var n int
	if _, err := fmt.Sscanf(version, "1.%d.0", &n); err != nil {
		return false
	}
	return n%2 == 1
}

// catalogVersion switches at minute 40 of every third hour.
func catalogVersion(t time.Time) string {
	n := (t.Unix() - 40*60) / (3 * 3600)
	return fmt.Sprintf("1.2.%d", n%1000)
}

// versionFor picks the version that serves one request of svc at t; roll is
// a uniform random number in [0,1) (the canary split).
func versionFor(svc string, t time.Time, roll float64) string {
	switch svc {
	case "checkout":
		prev, cur, share := checkoutRollout(t)
		if roll < share {
			return cur
		}
		return prev
	case "catalog":
		return catalogVersion(t)
	}
	if v, ok := baseVersions[svc]; ok {
		return v
	}
	return "1.0.0"
}

// incidentAt is incident() for a given time (minutes 0-3 of every 20).
func incidentAt(t time.Time) bool { return incidents && t.Minute()%20 < 4 }

// breakerOpen: checkout's circuit breaker to payment is open in the third
// minute of an incident, so checkout fails fast without calling payment.
func breakerOpen(t time.Time) bool { return incidentAt(t) && t.Minute()%20 == 2 }

// maxAttempts is checkout's retry policy for payment calls.
const maxAttempts = 3
