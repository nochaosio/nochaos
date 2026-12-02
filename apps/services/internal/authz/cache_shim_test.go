package authz

import (
	"context"
	"time"
)

// The benchmarks call the cache through these, so the same benchmark file
// measures the implementation before ttlcache (with its own shim) and now.

func benchGet(s *Server, ctx context.Context, key string) (string, error) { return s.get(ctx, key) }

func benchSeed(s *Server, key, v string, _ time.Time) { s.vals.Set(key, v) }
