package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"

	"github.com/nochaosio/nochaos/apps/services/internal/backends"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// eventPart is one daily partition of oop.events and its size on disk.
type eventPart struct {
	ID    string `json:"partition_id"`
	Bytes int64  `json:"bytes"`
}

// trimEvents keeps every account's events within their storage share
// (edition.Quota.StorageBytes; none in the community edition, where nothing
// is trimmed):
// VictoriaLogs and VictoriaTraces drop their oldest days themselves
// (-retention.maxDiskSpaceUsageBytes); ClickHouse only has a TTL, so the
// oldest daily partitions are dropped here. The newest partition is never
// dropped, so ingestion never loses today's data (the daily ceiling bounds
// how far one day can exceed the share).
func (s *Server) trimEvents(ctx context.Context) error {
	ts, err := s.store.Tenants(ctx, store.StatusActive, store.StatusGrace)
	if err != nil {
		return err
	}
	return forEachTenant(ctx, ts, jobTenantWorkers, func(ctx context.Context, t store.Tenant) error {
		if !t.EventsEnabled {
			return nil
		}
		share := s.quota(ctx, t).Storage(signals.Events)
		if share <= 0 {
			return nil
		}
		if n, err := s.trimTenantEvents(ctx, t.ID, share); err != nil {
			s.log.Debug("trim events", "tenant", t.ID, "err", err)
		} else if n > 0 {
			s.m.Add("oop_api_events_partitions_dropped_total", int64(n))
		}
		return nil
	})
}

// trimTenantEvents drops the oldest partitions while the table is above
// share and returns how many it dropped.
func (s *Server) trimTenantEvents(ctx context.Context, tenant string, share int64) (int, error) {
	body, err := s.chEraser(ctx, tenant, `SELECT partition_id, sum(bytes_on_disk) AS bytes FROM system.parts
		WHERE database='oop' AND table='events' AND active GROUP BY partition_id ORDER BY partition_id FORMAT JSON`)
	if err != nil {
		return 0, err
	}
	var res struct {
		Data []eventPart `json:"data"`
	}
	if err := json.Unmarshal(body, &res); err != nil {
		return 0, fmt.Errorf("parts: %w", err)
	}
	drop := partsToDrop(res.Data, share)
	for i, id := range drop {
		if _, err := s.chEraser(ctx, tenant, "ALTER TABLE oop.events DROP PARTITION ID '"+id+"'"); err != nil {
			return i, err
		}
		s.log.Info("events partition dropped to fit the pool", "tenant", tenant, "partition", id, "share", share)
	}
	return len(drop), nil
}

// partsToDrop returns the oldest partition ids to drop so the rest fits in
// share, never the newest one. Partition ids sort by day (YYYYMMDD).
func partsToDrop(parts []eventPart, share int64) []string {
	var total int64
	for _, p := range parts {
		total += p.Bytes
	}
	out := []string{}
	for i := 0; i < len(parts)-1 && total > share; i++ {
		if !validPartition(parts[i].ID) {
			continue
		}
		out = append(out, parts[i].ID)
		total -= parts[i].Bytes
	}
	return out
}

func validPartition(id string) bool {
	if len(id) != 8 {
		return false
	}
	return strings.Trim(id, "0123456789") == ""
}

// chEraser runs a statement as the eraser user (SELECT, ALTER DELETE and
// DROP PARTITION on oop.events only).
func (s *Server) chEraser(ctx context.Context, tenant, sql string) ([]byte, error) {
	q := url.Values{"max_execution_time": {"30"}, "output_format_json_quote_64bit_integers": {"0"}}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.backendURL(backends.Events.Name, tenant)+"/?"+q.Encode(), strings.NewReader(sql))
	if err != nil {
		return nil, err
	}
	req.Header.Set("X-ClickHouse-User", "eraser")
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("events database unreachable")
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("events database: %d %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return body, nil
}
