package notify

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/db"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
)

// Backoff between attempts of one message; after the last it is given up and
// the channel shows the error in the portal.
var Backoff = []time.Duration{time.Minute, 5 * time.Minute, 15 * time.Minute, time.Hour, 3 * time.Hour, 12 * time.Hour}

// lease is how long a claimed row stays invisible to other workers; a worker
// that dies mid-send leaves it to be retried after this.
const lease = 2 * time.Minute

// Worker delivers the outbox. Several can run (SKIP LOCKED claims).
type Worker struct {
	Store     *Store
	PublicURL string // portal base URL for the links in messages
	Log       *slog.Logger
	M         *metrics.Registry
	Interval  time.Duration
	Batch     int
	// Keep is how long delivered and given-up rows are kept.
	Keep time.Duration
}

type claimed struct {
	id       int64
	tenant   string
	channel  string
	kind     Kind
	sealed   []byte
	payload  []byte
	attempts int
}

func (w *Worker) defaults() {
	if w.Interval == 0 {
		w.Interval = 5 * time.Second
	}
	if w.Batch == 0 {
		w.Batch = 50
	}
	if w.Keep == 0 {
		w.Keep = 7 * 24 * time.Hour
	}
}

func (w *Worker) Run(ctx context.Context) {
	w.defaults()
	t := time.NewTicker(w.Interval)
	defer t.Stop()
	lastPrune := time.Time{}
	for {
		for {
			n, err := w.Once(ctx)
			if err != nil {
				w.Log.Warn("notify cycle", "err", err)
				break
			}
			if n < w.Batch {
				break
			}
		}
		if time.Since(lastPrune) > time.Hour {
			lastPrune = time.Now()
			// In batches (index notification_outbox_done): short transactions.
			if _, err := db.DeleteBefore(ctx, w.Store.DB, "notification_outbox", "created_at", "sent_at IS NOT NULL OR failed_at IS NOT NULL",
				time.Now().Add(-w.Keep), 5000, 40); err != nil {
				w.Log.Warn("notify prune", "err", err)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// Once claims and sends one batch; it returns how many rows it claimed.
func (w *Worker) Once(ctx context.Context) (int, error) {
	w.defaults()
	rows, err := w.Store.DB.Query(ctx, `UPDATE notification_outbox o SET next_attempt_at = now() + make_interval(secs => $2), attempts = o.attempts + 1
		FROM notification_channels c
		WHERE c.id = o.channel_id AND o.id IN (
			SELECT id FROM notification_outbox WHERE sent_at IS NULL AND failed_at IS NULL AND next_attempt_at <= now()
			ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED)
		RETURNING o.id, o.tenant_id, o.channel_id, c.kind, c.url_enc, o.payload, o.attempts`, w.Batch, lease.Seconds())
	if err != nil {
		return 0, err
	}
	var batch []claimed
	for rows.Next() {
		var c claimed
		if err := rows.Scan(&c.id, &c.tenant, &c.channel, &c.kind, &c.sealed, &c.payload, &c.attempts); err != nil {
			rows.Close()
			return 0, err
		}
		batch = append(batch, c)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}
	w.deliverAll(ctx, batch)
	return len(batch), nil
}

// Sending bounds: at most sendParallel messages at once, each for at most
// sendTimeout, and nothing starts once the claim is close to its lease (the
// row may then be claimed again elsewhere). With the default batch, the
// whole batch takes at most Batch/sendParallel*sendTimeout = 50 s, well
// inside the lease.
const (
	sendParallel = 10
	sendTimeout  = 10 * time.Second
	leaseMargin  = 20 * time.Second
)

// deliverAll sends a claimed batch. Rows not started before the deadline
// are left as claimed: they are retried when their lease ends.
func (w *Worker) deliverAll(ctx context.Context, batch []claimed) {
	bctx, cancel := context.WithTimeout(ctx, lease-leaseMargin)
	defer cancel()
	sem := make(chan struct{}, sendParallel)
	var wg sync.WaitGroup
	for _, c := range batch {
		select {
		case sem <- struct{}{}:
		case <-bctx.Done():
		}
		if bctx.Err() != nil {
			break
		}
		wg.Add(1)
		go func() {
			defer func() { <-sem; wg.Done() }()
			w.deliver(bctx, ctx, c)
		}()
	}
	wg.Wait()
}

// deliver sends one message within batchCtx and records the outcome with
// ctx. The outcome is recorded only while the row is still this claim (same
// attempts, not sent): a row whose lease ran out and was claimed again
// belongs to the newer claim.
func (w *Worker) deliver(batchCtx, ctx context.Context, c claimed) {
	var e Event
	err := json.Unmarshal(c.payload, &e)
	var webhook string
	if err == nil {
		webhook, err = w.Store.Cipher.Open(c.tenant, c.kind, c.sealed)
	}
	if err == nil {
		if e.RuleID != "" && w.PublicURL != "" {
			e.Link = strings.TrimRight(w.PublicURL, "/") + "/alerts/" + e.RuleID
		}
		sendCtx, cancel := context.WithTimeout(batchCtx, sendTimeout)
		err = Send(sendCtx, c.kind, webhook, e)
		cancel()
	} else {
		err = &SendError{Permanent: true, Msg: err.Error()}
	}
	if err == nil {
		w.inc("sent", c.kind)
		_, dbErr := w.Store.DB.Exec(ctx, `UPDATE notification_outbox SET sent_at=now(), error='' WHERE id=$1 AND attempts=$2 AND sent_at IS NULL`, c.id, c.attempts)
		w.logDB(dbErr)
		w.logDB(w.Store.Record(ctx, c.tenant, c.channel, nil))
		return
	}
	var se *SendError
	permanent := errors.As(err, &se) && se.Permanent
	if permanent || c.attempts > len(Backoff) {
		w.inc("failed", c.kind)
		_, dbErr := w.Store.DB.Exec(ctx, `UPDATE notification_outbox SET failed_at=now(), error=$2 WHERE id=$1 AND attempts=$3 AND sent_at IS NULL`, c.id, truncate(err.Error(), 500), c.attempts)
		w.logDB(dbErr)
		w.logDB(w.Store.Record(ctx, c.tenant, c.channel, err))
		w.Log.Info("notification given up", "tenant", c.tenant, "channel", c.channel, "attempts", c.attempts, "err", err)
		return
	}
	w.inc("retry", c.kind)
	wait := Backoff[c.attempts-1]
	if se != nil && se.RetryAfter > wait {
		wait = se.RetryAfter
	}
	_, dbErr := w.Store.DB.Exec(ctx, `UPDATE notification_outbox SET next_attempt_at=now() + make_interval(secs => $2), error=$3 WHERE id=$1 AND attempts=$4 AND sent_at IS NULL`, c.id, wait.Seconds(), truncate(err.Error(), 500), c.attempts)
	w.logDB(dbErr)
	w.logDB(w.Store.Record(ctx, c.tenant, c.channel, err))
}

func (w *Worker) inc(outcome string, kind Kind) {
	if w.M != nil {
		w.M.Inc("oop_notifications_total", "outcome", outcome, "kind", string(kind))
	}
}

func (w *Worker) logDB(err error) {
	if err != nil {
		w.Log.Warn("notify bookkeeping", "err", err)
	}
}
