package store

import (
	"context"
	"time"

	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// Usage and insights, written by Flink.

type UsageDay struct {
	Day    time.Time `json:"day"`
	Signal string    `json:"signal"`
	Bytes  int64     `json:"bytes"`
	Items  int64     `json:"items"`
}

func (s *Store) UsageDays(ctx context.Context, tenantID string, days int) ([]UsageDay, error) {
	rows, err := s.DB.Query(ctx, `
		SELECT day, signal, bytes, items FROM usage_day
		WHERE tenant_id=$1 AND day >= current_date - $2::int ORDER BY day, signal`, tenantID, days)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []UsageDay
	for rows.Next() {
		var u UsageDay
		if err := rows.Scan(&u.Day, &u.Signal, &u.Bytes, &u.Items); err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

// MonthItems returns this month's record count per signal (spans, log lines,
// datapoints, events, sessions), summed from the durable daily history the
// usage aggregator keeps.
func (s *Store) MonthItems(ctx context.Context, tenantID string) (map[string]int64, error) {
	rows, err := s.DB.Query(ctx, `
		SELECT signal, coalesce(sum(items),0) FROM usage_day
		WHERE tenant_id=$1 AND day >= date_trunc('month', current_date) GROUP BY signal`, tenantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int64{}
	for rows.Next() {
		var sig string
		var n int64
		if err := rows.Scan(&sig, &n); err != nil {
			return nil, err
		}
		out[sig] = n
	}
	return out, rows.Err()
}

func (s *Store) MonthBytes(ctx context.Context, tenantID string) (int64, error) {
	var b int64
	err := s.DB.QueryRow(ctx, `
		SELECT coalesce(sum(bytes),0) FROM usage_day WHERE tenant_id=$1 AND day >= date_trunc('month', current_date)`, tenantID).Scan(&b)
	return b, err
}

type Service struct {
	Name        string    `json:"name"`
	Environment string    `json:"environment"`
	FirstSeen   time.Time `json:"first_seen"`
	LastSeen    time.Time `json:"last_seen"`
}

func (s *Store) Services(ctx context.Context, tenantID string) ([]Service, error) {
	rows, err := s.DB.Query(ctx, `
		SELECT service_name, environment, first_seen, last_seen FROM insights_services
		WHERE tenant_id=$1 ORDER BY last_seen DESC LIMIT 500`, tenantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Service
	for rows.Next() {
		var sv Service
		if err := rows.Scan(&sv.Name, &sv.Environment, &sv.FirstSeen, &sv.LastSeen); err != nil {
			return nil, err
		}
		out = append(out, sv)
	}
	return out, rows.Err()
}

// MonthBytesBySignal is what each signal ingested this month (UTC),
// informational: there is no monthly allowance.
func (s *Store) MonthBytesBySignal(ctx context.Context, tenant string) (map[string]int64, error) {
	rows, err := s.DB.Query(ctx, `SELECT signal, sum(bytes) FROM usage_day WHERE tenant_id=$1
 AND day>=date_trunc('month',now() AT TIME ZONE 'UTC')::date AND day<(date_trunc('month',now() AT TIME ZONE 'UTC')+interval '1 month')::date GROUP BY signal`, tenant)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int64{}
	for rows.Next() {
		var sig string
		var n int64
		if err := rows.Scan(&sig, &n); err != nil {
			return nil, err
		}
		out[sig] = n
	}
	return out, rows.Err()
}

// SignalVolume is what one signal ingested (uncompressed bytes) since a day.
type SignalVolume struct {
	Bytes int64
	Days  int // days with data
	Today int64
}

// VolumesSince returns, per signal, the bytes ingested from since (a UTC
// date) until now and today's bytes. It feeds the Usage page's growth rates
// (and, through extension.Host.StoredPerDay, an edition's pool split).
func (s *Store) VolumesSince(ctx context.Context, tenant string, since time.Time) (map[signals.Signal]SignalVolume, error) {
	rows, err := s.DB.Query(ctx, `SELECT signal, coalesce(sum(bytes),0), count(DISTINCT day),
		coalesce(sum(bytes) FILTER (WHERE day = (now() AT TIME ZONE 'UTC')::date),0)
		FROM usage_day WHERE tenant_id=$1 AND day >= $2::date GROUP BY signal`, tenant, since.UTC().Format("2006-01-02"))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[signals.Signal]SignalVolume{}
	for rows.Next() {
		var sig string
		var v SignalVolume
		if err := rows.Scan(&sig, &v.Bytes, &v.Days, &v.Today); err != nil {
			return nil, err
		}
		out[signals.Signal(sig)] = v
	}
	return out, rows.Err()
}
