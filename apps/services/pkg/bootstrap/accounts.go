package bootstrap

import (
	"context"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/nochaosio/nochaos/apps/services/internal/db"
)

// Migrate applies the platform's migrations to pool. The API does it on
// every start; another edition's tests and tools call it before using the
// database, then apply their own schema (Extensions.Migrate).
func Migrate(ctx context.Context, pool *pgxpool.Pool) error { return db.Migrate(ctx, pool) }
