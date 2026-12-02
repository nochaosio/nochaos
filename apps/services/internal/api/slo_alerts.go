package api

import (
	"context"
	"errors"
	"fmt"
	"math"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/nochaosio/nochaos/apps/services/internal/alerts"
)

// SLOAlerts evaluates slo alert rules (alerts.KindSLO) with the same queries
// and burn-rate math as the SLO pages (evaluateSLO), so a notification and
// the page it links to never disagree. Wired in the alerter and the API.
type SLOAlerts struct{ DB *pgxpool.Pool }

// EvaluateSLO implements alerts.SLOSource.
func (a *SLOAlerts) EvaluateSLO(ctx context.Context, tenant, id, metric string) alerts.Result {
	if !sloIDRe.MatchString(id) {
		return alerts.Result{Err: errors.New("invalid SLO id")}
	}
	end := sloWindowEnd(time.Now())
	var d SLO
	var in sloInput
	counts := make([]int64, 2*len(sloWindows)+2)
	err := a.DB.QueryRow(ctx, `SELECT `+sloColumns+`, w.* FROM slos s `+sloWindowsSQL("$3", "$4")+`
		WHERE s.tenant_id = $1 AND s.id = $2`, tenant, id, end, latencyBoundsMS).
		Scan(append(sloDest(&d), windowsDest(&in, counts)...)...)
	if errors.Is(err, pgx.ErrNoRows) {
		return alerts.Result{Err: errors.New("the SLO was deleted: delete this alert or point it to another SLO")}
	}
	if err != nil {
		return alerts.Result{Err: fmt.Errorf("slo: %w", err)}
	}
	return sloRuleResult(evaluateSLO(windowsInput(d, end, counts, in)), metric)
}

// sloRuleResult turns an SLO status into the value of an slo rule: among the
// burn-rate alerts of the severity (page or ticket), the worst ratio of the
// smaller of its two burn rates to its threshold. An alert fires when both
// windows burn at or above the threshold, so the ratio reaches 1 exactly
// when one of them fires. No traffic in the SLO window is no data.
func sloRuleResult(st SLOStatus, metric string) alerts.Result {
	if st.State == sloNoData {
		return alerts.Result{}
	}
	worst, found := 0.0, false
	var at SLOAlert
	for _, a := range st.Alerts {
		if a.Severity != metric || a.Threshold <= 0 {
			continue
		}
		ratio := math.Min(a.LongBurn, a.ShortBurn) / a.Threshold
		if !found || ratio > worst {
			worst, at, found = ratio, a, true
		}
	}
	if !found {
		return alerts.Result{Err: fmt.Errorf("slo metric must be page or ticket, not %q", metric)}
	}
	return alerts.Result{
		Value: round6(worst), HasData: true,
		Message: fmt.Sprintf("Burn rate %s over %s and %s over %s; the %s alert fires at %s.",
			fmtBurn(at.LongBurn), at.LongWindow, fmtBurn(at.ShortBurn), at.ShortWindow, at.Name, fmtBurn(at.Threshold)),
	}
}

func fmtBurn(v float64) string { return fmt.Sprintf("%.3g", v) }
