package router

import (
	"context"
	"errors"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/ttlcache"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// GateTTL is how long an accepted tenant is trusted without asking Redis
// again: below authz's FreshFor (5 s), and only a fallback, since Watch
// drops the entry as soon as the tenant changes.
const GateTTL = 2 * time.Second

var errTenantState = errors.New("tenant state unavailable")

// TenantGate answers Router.AcceptTenant from the tenant state in Redis.
// Only accepting answers are cached: a tenant turning active again (or a
// Redis error) is seen on the next forward, as without a cache, and a
// suspension or deletion reaches Watch through the same pub/sub
// notification authz invalidates on. The deadline of an account of the
// account class is checked on every call against the cached one.
type TenantGate struct {
	rdb   *redis.Client
	now   func() time.Time
	c     *ttlcache.Cache[gateState]
	class signals.AccountClass
}

type gateState struct {
	accept      bool
	hasDeadline bool
	deadline    int64 // Unix ms, accounts of the class only
}

func NewTenantGate(rdb *redis.Client) *TenantGate {
	g := &TenantGate{rdb: rdb, now: time.Now, class: signals.Class()}
	g.c = ttlcache.New(ttlcache.Options[gateState]{
		TTL: GateTTL, MaxEntries: 100_000,
		Now:  func() time.Time { return g.now() },
		Load: g.load,
		Keep: func(s gateState) bool { return s.accept },
	})
	return g
}

// Accept reports whether data for tenant is forwarded; an error makes the
// collector retry.
func (g *TenantGate) Accept(ctx context.Context, tenant string) (bool, error) {
	s, err := g.c.Get(ctx, tenant)
	if err != nil {
		return false, err
	}
	if !s.accept {
		return false, nil
	}
	return !s.hasDeadline || g.now().UnixMilli() < s.deadline, nil
}

func (g *TenantGate) load(ctx context.Context, tenant string) (gateState, error) {
	status, err := g.rdb.Get(ctx, keys.TenantStatus(tenant)).Result()
	if errors.Is(err, redis.Nil) {
		return gateState{}, errTenantState
	}
	if err != nil {
		return gateState{}, err
	}
	if status != "active" && status != "grace" {
		return gateState{}, nil
	}
	if !g.class.Has(tenant) {
		return gateState{accept: true}, nil
	}
	deadline, err := g.rdb.Get(ctx, keys.TenantDeadline(tenant)).Int64()
	if errors.Is(err, redis.Nil) {
		return gateState{}, nil
	}
	if err != nil {
		return gateState{}, err
	}
	return gateState{accept: true, hasDeadline: true, deadline: deadline}, nil
}

// Watch drops a tenant's entry when its status changes, and every entry
// whenever the subscription is (re)established, since notifications sent
// while it was down are lost. Blocks until ctx is done.
func (g *TenantGate) Watch(ctx context.Context) {
	sub := g.rdb.Subscribe(ctx, keys.ChanTenantChanged)
	defer sub.Close()
	ch := sub.ChannelWithSubscriptions()
	for {
		select {
		case <-ctx.Done():
			return
		case msg, ok := <-ch:
			if !ok {
				return
			}
			switch m := msg.(type) {
			case *redis.Subscription:
				g.c.Clear()
			case *redis.Message:
				g.c.Delete(m.Payload)
			}
		}
	}
}
