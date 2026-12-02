package privacy

import (
	"context"
	"encoding/json"
	"sync"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/ttlcache"
)

// Loader fetches a tenant's policy JSON; (nil, nil) means no policy.
type Loader func(ctx context.Context, tenant string) ([]byte, error)

// Cache keeps compiled maskers per tenant. A policy is refreshed after TTL;
// when the source fails, a previously loaded policy keeps being used for up
// to Stale, after which (or with nothing loaded) Get fails so the caller can
// ask for a retry instead of storing data unmasked. One refresh per tenant
// runs at a time, so a policy is fetched and compiled once per expiry.
//
// The fields are read on first use; set them before calling Get.
type Cache struct {
	Load  Loader
	TTL   time.Duration
	Stale time.Duration
	Now   func() time.Time

	once sync.Once
	c    *ttlcache.Cache[*Masker] // nil masker: no policy
}

// maxTenants bounds the cache; past it the oldest policy is reloaded on use.
const maxTenants = 100_000

func NewCache(load Loader) *Cache {
	return &Cache{Load: load, TTL: 15 * time.Second, Stale: 10 * time.Minute, Now: time.Now}
}

func (c *Cache) cache() *ttlcache.Cache[*Masker] {
	c.once.Do(func() {
		c.c = ttlcache.New(ttlcache.Options[*Masker]{
			TTL: c.TTL, Stale: c.Stale, MaxEntries: maxTenants,
			Now:  c.Now,
			Load: c.fetch,
		})
	})
	return c.c
}

// Invalidate forces the next Get of tenant to reload.
func (c *Cache) Invalidate(tenant string) { c.cache().Delete(tenant) }

func (c *Cache) Get(ctx context.Context, tenant string) (*Masker, error) {
	return c.cache().Get(ctx, tenant)
}

func (c *Cache) fetch(ctx context.Context, tenant string) (*Masker, error) {
	raw, err := c.Load(ctx, tenant)
	if err != nil || raw == nil {
		return nil, err
	}
	var p Policy
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, err
	}
	if p.Empty() {
		return nil, nil
	}
	return Compile(p)
}
