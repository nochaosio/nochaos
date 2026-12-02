package api

import (
	"context"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/objstore"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

const (
	rumIdleTimeout = 30 * time.Minute
	rumMaxAge      = 8 * time.Hour
)

// rumReap closes sessions the client never closed: the tab was killed, the
// phone locked, the network dropped. Without it they stay active forever,
// which breaks duration statistics and status filters.
func (s *Server) rumReap(ctx context.Context) error {
	n, err := s.rum.ExpireIdle(ctx, rumIdleTimeout, rumMaxAge, 500)
	if err != nil {
		return err
	}
	if n > 0 {
		s.m.Add("oop_rum_sessions_expired_total", n)
	}
	return nil
}

// rumRetention deletes whole tenant-days past the sessions retention the
// edition's Limits give each tenant (none: kept until the stores drop them):
// objects first, index rows second, so a row never points at bytes that
// are already gone.
func (s *Server) rumRetention(ctx context.Context) error {
	tenants, err := s.store.Tenants(ctx, tenantStatuses...)
	if err != nil {
		return err
	}
	for _, t := range tenants {
		days := s.quota(ctx, t).Retention(edition.Sessions)
		if days <= 0 {
			continue
		}
		if err := s.rumRetainTenant(ctx, t.ID, days); err != nil {
			return err
		}
	}
	return nil
}

func (s *Server) rumRetainTenant(ctx context.Context, tenant string, retentionDays int) error {
	days, err := s.rum.FindExpiredDays(ctx, tenant, retentionDays, 50)
	if err != nil {
		return err
	}
	for _, d := range days {
		if s.objects != nil {
			if _, err := s.objects.DeletePrefix(ctx, objstore.DayPrefix(d.TenantID, d.Day)); err != nil {
				s.log.Error("rum retention: delete objects", "tenant", d.TenantID, "day", d.Day.Format(objstore.DateLayout), "err", err)
				continue
			}
		}
		rows, err := s.rum.DeleteDay(ctx, d.TenantID, d.Day)
		if err != nil {
			return err
		}
		s.m.Add("oop_rum_sessions_deleted_total", rows, "reason", "retention")
		s.log.Info("rum retention", "tenant", d.TenantID, "day", d.Day.Format(objstore.DateLayout), "sessions", rows)
	}
	return nil
}

// rumStorage publishes each tenant's recording bytes (usage page, quota)
// and raises or clears the sessions quota that authz enforces at the edge.
func (s *Server) rumStorage(ctx context.Context) error {
	used, err := s.rum.StorageByTenant(ctx)
	if err != nil {
		return err
	}
	tenants, err := s.store.Tenants(ctx, "provisioning", "active", "grace", "expired")
	if err != nil {
		return err
	}
	// Redis round trips of several tenants at once; a failure does not stop the others.
	return forEachTenant(ctx, tenants, jobTenantWorkers, func(ctx context.Context, t store.Tenant) error {
		bytes := used[t.ID]
		if err := s.state.SetSignalStorage(ctx, t.ID, string(signals.Sessions), bytes); err != nil {
			return err
		}
		// No storage limit (community): nothing to block.
		limit := s.quota(ctx, t).Storage(edition.Sessions)
		switch {
		case limit <= 0:
			return s.state.ClearQuota(ctx, t.ID, string(signals.Sessions))
		case bytes >= limit:
			return s.state.SetQuota(ctx, t.ID, string(signals.Sessions), "storage")
		case float64(bytes) < float64(limit)*0.95:
			return s.state.ClearQuota(ctx, t.ID, string(signals.Sessions))
		}
		return nil
	})
}

// rumErase removes a data subject's sessions and recordings; part of the
// privacy erasure request.
func (s *Server) rumErase(ctx context.Context, tenant, value string) (int, error) {
	erased, err := s.rum.EraseUser(ctx, tenant, value)
	if err != nil {
		return 0, err
	}
	for _, e := range erased {
		if s.objects == nil {
			continue
		}
		if _, err := s.objects.DeletePrefix(ctx, objstore.SessionPrefix(tenant, e.SessionID, e.StartedAt)); err != nil {
			s.log.Warn("erase recording", "tenant", tenant, "session", e.SessionID, "err", err)
		}
	}
	return len(erased), nil
}
