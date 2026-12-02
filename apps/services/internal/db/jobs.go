package db

import (
	"context"
	"fmt"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Background jobs run in every replica of a service. Two primitives keep
// them from doing the same work several times:
//
//   - Claim (table job_runs): a job runs at most once per interval across
//     the cluster, by the database clock, without holding a connection;
//   - TryLock (a named session advisory lock): at most one replica runs a
//     job at a time, for jobs that must never overlap (purges, account
//     purges, capacity rebalancing, the alerter).

// LockClass is the first key of the two-key advisory locks taken by name
// (pg_try_advisory_lock(LockClass, hashtext(name))). The two-key form lives
// in its own key space, so it never collides with the single bigint locks
// of the migrations (7212001), tenant-sync (7212025) and the others.
const LockClass = 7212

// Execer is the part of a pool or a transaction Claim needs.
type Execer interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

// claimSQL inserts the job's row on its first run and otherwise moves
// started_at forward only when the last start is at least $2 seconds old.
// One statement, so two replicas racing for the same run cannot both win.
const claimSQL = `INSERT INTO job_runs (name, started_at) VALUES ($1, now())
	ON CONFLICT (name) DO UPDATE SET started_at = now()
	WHERE job_runs.started_at <= now() - make_interval(secs => $2)`

// Claim reports whether this caller should run job name now: true at most
// once per every across all the replicas. It records the start before the
// work, so a failed run waits for the next interval like a good one.
func Claim(ctx context.Context, q Execer, name string, every time.Duration) (bool, error) {
	tag, err := q.Exec(ctx, claimSQL, name, every.Seconds())
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() == 1, nil
}

// ClaimSlack is how much earlier than its interval a periodic job may claim
// its next run. Replica tickers drift against the database clock by a few
// milliseconds; without slack, a run due at exactly the interval could miss
// by that drift and wait a whole interval more.
func ClaimSlack(every time.Duration) time.Duration {
	return every - every/10
}

// TryLock takes the advisory lock name on a dedicated connection without
// waiting. ok is false when another session holds it. release unlocks and
// returns the connection; it must be called once when ok.
func TryLock(ctx context.Context, pool *pgxpool.Pool, name string) (release func(), ok bool, err error) {
	conn, err := pool.Acquire(ctx)
	if err != nil {
		return nil, false, err
	}
	if err := conn.QueryRow(ctx, `SELECT pg_try_advisory_lock($1, hashtext($2))`, LockClass, name).Scan(&ok); err != nil || !ok {
		conn.Release()
		return nil, false, err
	}
	return func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if _, err := conn.Exec(cleanup, `SELECT pg_advisory_unlock($1, hashtext($2))`, LockClass, name); err != nil {
			// Closing the session is the other way to drop its locks.
			_ = conn.Conn().Close(cleanup)
		}
		conn.Release()
	}, true, nil
}

// DeleteBefore deletes the rows of table whose column is before cutoff, in
// batches of batch rows (short transactions, short row locks), at most
// maxBatches per call; where narrows the rows further ("" for none). Table,
// column and where are constants of the caller, never input. It returns how
// many rows it deleted; the rest goes on the next call.
func DeleteBefore(ctx context.Context, q Execer, table, column, where string, cutoff time.Time, batch, maxBatches int) (int64, error) {
	cond := column + " < $1"
	if where != "" {
		cond += " AND (" + where + ")"
	}
	sql := `DELETE FROM ` + table + ` WHERE ctid = ANY (ARRAY(SELECT ctid FROM ` + table + ` WHERE ` + cond + ` LIMIT ` + strconv.Itoa(batch) + `))`
	var total int64
	for range maxBatches {
		tag, err := q.Exec(ctx, sql, cutoff)
		if err != nil {
			return total, fmt.Errorf("prune %s: %w", table, err)
		}
		total += tag.RowsAffected()
		if tag.RowsAffected() < int64(batch) {
			break
		}
	}
	return total, nil
}
