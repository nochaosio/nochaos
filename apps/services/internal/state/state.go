// Package state mirrors into Redis the state the ingestion path must read in
// microseconds: valid tokens, and each tenant's status and plan.
// PostgreSQL is the source of truth; Reconcile rebuilds Redis from scratch.
package state

import (
	"context"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

type State struct{ R *redis.Client }

// PutToken stores the scope of a key: its tenant and environment.
func (s State) PutToken(ctx context.Context, hash, tenant, environment string) error {
	return s.R.HSet(ctx, keys.Token(hash), "tenant", tenant, "env", environment).Err()
}

// RevokedTombstoneTTL outlives any Reconcile pass (one a minute, seconds each).
const RevokedTombstoneTTL = time.Hour

// dropToken removes a key Redis holds but PostgreSQL no longer lists (a
// deleted tenant, a revocation already tombstoned) and notifies authz. No
// tombstone: the key may come back legitimately (a tenant restored).
func (s State) dropToken(ctx context.Context, hash string) error {
	pipe := s.R.TxPipeline()
	pipe.Del(ctx, keys.Token(hash))
	pipe.Publish(ctx, keys.ChanTokenRevoked, hash)
	_, err := pipe.Exec(ctx)
	return err
}

// RevokeToken deletes the key, leaves a tombstone so a Reconcile pass with an
// older snapshot cannot write it back (#102), and notifies every authz replica.
func (s State) RevokeToken(ctx context.Context, hash string) error {
	pipe := s.R.TxPipeline()
	pipe.Del(ctx, keys.Token(hash))
	pipe.Set(ctx, keys.TokenRevoked(hash), "1", RevokedTombstoneTTL)
	pipe.Publish(ctx, keys.ChanTokenRevoked, hash)
	_, err := pipe.Exec(ctx)
	return err
}

// putTokenUnlessRevoked writes a key from a Reconcile snapshot unless it was
// revoked meanwhile (tombstone): token hashes are never reused, so a
// tombstone means the snapshot is stale for that key.
var putTokenUnlessRevoked = redis.NewScript(`
if redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
redis.call('HSET', KEYS[1], 'tenant', ARGV[1], 'env', ARGV[2])
return 1`)

// Writes stamp the tenant with the Redis server time, so Reconcile can tell
// a change made after its PostgreSQL snapshot and leave it alone.
var setTenant = redis.NewScript(`
local t = redis.call('TIME')
redis.call('SET', KEYS[1], ARGV[1])
redis.call('SET', KEYS[2], ARGV[2])
redis.call('SET', KEYS[3], t[1] * 1000 + math.floor(t[2] / 1000))
redis.call('PUBLISH', ARGV[3], ARGV[4])
return 1`)

var setEvents = redis.NewScript(`
local t = redis.call('TIME')
redis.call('SET', KEYS[1], ARGV[1])
redis.call('SET', KEYS[2], t[1] * 1000 + math.floor(t[2] / 1000))
redis.call('PUBLISH', ARGV[2], ARGV[3])
return 1`)

// reconcileTenant writes a snapshot taken at ARGV[4] unless the API changed
// the tenant after it: a slow loop must not put back "provisioning" over the
// "active" the activation job just wrote (ingestion refused for a minute).
var reconcileTenant = redis.NewScript(`
local w = tonumber(redis.call('GET', KEYS[4]) or '0')
if w > tonumber(ARGV[4]) then return 0 end
redis.call('SET', KEYS[1], ARGV[1])
redis.call('SET', KEYS[2], ARGV[2])
redis.call('SET', KEYS[3], ARGV[3])
redis.call('PUBLISH', ARGV[5], ARGV[6])
return 1`)

// SetTenant records the tenant status and plan and notifies every authz replica.
func (s State) SetTenant(ctx context.Context, tenant, status, plan string) error {
	return setTenant.Run(ctx, s.R, []string{keys.TenantStatus(tenant), keys.TenantPlan(tenant), keys.TenantWrittenAt(tenant)},
		status, plan, keys.ChanTenantChanged, tenant).Err()
}

// SetEvents records whether the tenant accepts events (docs/decisions.md D20).
func (s State) SetEvents(ctx context.Context, tenant string, enabled bool) error {
	return setEvents.Run(ctx, s.R, []string{keys.TenantEvents(tenant), keys.TenantWrittenAt(tenant)},
		flag(enabled), keys.ChanTenantChanged, tenant).Err()
}

func flag(on bool) string {
	if on {
		return "1"
	}
	return "0"
}

// SetSignalStorage publishes the bytes a tenant holds on a signal the usage
// reporter does not measure (sessions live in object storage, not in the
// tenant namespace), in the hash the usage page reads.
func (s State) SetSignalStorage(ctx context.Context, tenant, signal string, bytes int64) error {
	return s.R.HSet(ctx, keys.Storage(tenant), signal, bytes).Err()
}

// SetQuota blocks a signal at the edge (authz answers 429 with the reason).
func (s State) SetQuota(ctx context.Context, tenant, signal, reason string) error {
	return s.R.Set(ctx, keys.Quota(tenant, signal), reason, 0).Err()
}

// ClearQuota lifts the block.
func (s State) ClearQuota(ctx context.Context, tenant, signal string) error {
	return s.R.Del(ctx, keys.Quota(tenant, signal)).Err()
}

// Reconcile makes Redis match PostgreSQL: writes current tokens and tenants
// and removes tokens that no longer exist.
func (s State) Reconcile(ctx context.Context, st *store.Store) error {
	valid, err := st.ActiveTokenHashes(ctx)
	if err != nil {
		return err
	}
	// Redis time before the snapshot: anything the API writes after it is newer.
	snapshot, err := s.R.Time(ctx).Result()
	if err != nil {
		return err
	}
	tenants, err := st.Tenants(ctx, store.StatusPending, store.StatusProvisioning, store.StatusActive, store.StatusGrace, store.StatusExpired, store.StatusSuspended, store.StatusDeleted)
	if err != nil {
		return err
	}
	// (Deadlines of accounts, extension.Host.SetTenantDeadline, are
	// rebuilt by the extension that sets them.)
	for _, t := range tenants {
		err := reconcileTenant.Run(ctx, s.R, []string{keys.TenantStatus(t.ID), keys.TenantPlan(t.ID), keys.TenantEvents(t.ID), keys.TenantWrittenAt(t.ID)},
			t.Status, t.PlanID, flag(t.EventsEnabled), snapshot.UnixMilli(), keys.ChanTenantChanged, t.ID).Err()
		if err != nil {
			return err
		}
	}
	for h, sc := range valid {
		if err := putTokenUnlessRevoked.Run(ctx, s.R, []string{keys.Token(h), keys.TokenRevoked(h)}, sc.Tenant, sc.Environment).Err(); err != nil {
			return err
		}
	}
	iter := s.R.Scan(ctx, 0, keys.Token("*"), 500).Iterator()
	for key := range iter.Vals(ctx) {
		h := strings.TrimPrefix(key, keys.Token(""))
		if _, ok := valid[h]; !ok {
			if err := s.dropToken(ctx, h); err != nil {
				return err
			}
		}
	}
	return iter.Err()
}
