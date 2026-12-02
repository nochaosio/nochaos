// Command tenant-router fans out OTLP from the consumer collectors to the
// backends of each tenant, applying the tenant's data controls on the way.
package main

import (
	"context"
	"errors"

	"github.com/nochaosio/nochaos/apps/services/pkg/bootstrap"

	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/env"
	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/privacy"
	"github.com/nochaosio/nochaos/apps/services/internal/router"
	"github.com/nochaosio/nochaos/apps/services/internal/run"
)

func main() {
	log := run.Logger("tenant-router")
	// The edition: the community's fixed stores, or a t-<id> stack each.
	bootstrap.Setup(log)
	ctx, cancel := run.Context()
	defer cancel()
	defer run.Trace(ctx, log, "tenant-router")()

	m := metrics.New()
	mux := run.Mux(m)
	rt := router.New(m)
	rt.Log = log

	rdb := run.Redis(run.RedisTimeouts{})
	defer rdb.Close()
	// Tenant state is cached for a moment (router.GateTTL) and dropped on
	// every tenant change notification, like authz's cache.
	gate := router.NewTenantGate(rdb)
	rt.AcceptTenant = gate.Accept
	go gate.Watch(ctx)
	cache := privacy.NewCache(func(ctx context.Context, tenant string) ([]byte, error) {
		b, err := rdb.Get(ctx, keys.TenantPrivacy(tenant)).Bytes()
		if errors.Is(err, redis.Nil) {
			return nil, nil
		}
		return b, err
	})
	rt.Privacy = cache.Get
	// Policy changes apply within a second instead of waiting for the TTL.
	go func() {
		sub := rdb.Subscribe(ctx, keys.ChanPrivacyChanged)
		defer sub.Close()
		for msg := range sub.Channel() {
			cache.Invalidate(msg.Payload)
		}
	}()

	mux.Handle("/", rt)
	if err := run.Serve(ctx, log, env.String("LISTEN", ":4318"), mux); err != nil {
		run.Fatal(log, "serve", err)
	}
}
