package dataexport

import (
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"log/slog"
	"sync"
	"sync/atomic"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/privacy"
)

// Record is one message of a Kafka topic.
type Record struct {
	Topic  string
	Tenant string // x-tenant-id header, or the message key (events.raw)
	Value  []byte
}

// Source delivers records and commits what it delivered. Commit marks every
// record returned by Poll so far as done.
type Source interface {
	// Poll waits for records until ctx is done; it may return none.
	Poll(ctx context.Context) ([]Record, error)
	Commit(ctx context.Context) error
}

// Destinations answers the current destination of an organization.
type Destinations interface {
	Lookup(tenant string) (Destination, bool)
}

// Topics maps the Kafka topics to the folders of the bucket.
var Topics = map[string]Signal{
	"otlp.traces":  Spans,
	"otlp.metrics": Metrics,
	"otlp.logs":    Logs,
	"events.raw":   Events,
}

// Exporter reads records, keeps one compressed buffer per organization,
// signal and environment, and uploads them by size or age. Offsets are
// committed only after every buffer was uploaded or given up on, so a
// healthy destination gets every record at least once.
//
// A failing destination never holds the others back: its uploads are tried
// once per flush, then a circuit breaker drops its records (counted) for a
// growing pause. Nochaos itself still has the data in its stores.
type Exporter struct {
	Source       Source
	Destinations Destinations
	Uploader     Uploader
	// Privacy returns the organization's data-control masker (nil: none).
	// An error means the policy is unknown: the record is dropped, never
	// exported unmasked.
	Privacy func(ctx context.Context, tenant string) (*privacy.Masker, error)
	// Report receives the outcome of each flush per organization (status
	// shown in the portal). May be nil.
	Report func(tenant string, r Result)

	Writer         string        // unique per process (WriterID)
	FlushInterval  time.Duration // the age that flushes every buffer (60 s)
	MaxObjectBytes int64         // the raw size that flushes one buffer (64 MiB)
	MaxBufferBytes int64         // all buffers together; over it, flush all (256 MiB)
	Workers        int           // parallel uploads in a flush (8)
	Now            func() time.Time
	Log            *slog.Logger
	M              *metrics.Registry

	buffers  map[bufKey]*buffer
	buffered atomic.Int64
	seq      atomic.Uint64
	breakers map[string]*breaker
}

type bufKey struct {
	tenant string
	signal Signal
	env    string
}

type buffer struct {
	gz      *gzip.Writer
	out     bytes.Buffer
	raw     int64
	records int64
}

func newBuffer() *buffer {
	b := &buffer{}
	b.gz, _ = gzip.NewWriterLevel(&b.out, gzip.DefaultCompression)
	return b
}

func (b *buffer) add(line []byte) {
	_, _ = b.gz.Write(line) // writes to memory: no error
	_, _ = b.gz.Write([]byte{'\n'})
	b.raw += int64(len(line)) + 1
	b.records++
}

// breaker pauses an organization whose uploads keep failing.
type breaker struct {
	failures  int
	openUntil time.Time
}

const (
	breakerBase = time.Minute
	breakerMax  = 15 * time.Minute
)

func (b *breaker) open(now time.Time) bool { return now.Before(b.openUntil) }

func (b *breaker) fail(now time.Time) {
	b.failures++
	d := breakerBase << min(b.failures-1, 4)
	b.openUntil = now.Add(min(d, breakerMax))
}

func (e *Exporter) defaults() {
	if e.FlushInterval <= 0 {
		e.FlushInterval = time.Minute
	}
	if e.MaxObjectBytes <= 0 {
		e.MaxObjectBytes = 64 << 20
	}
	if e.MaxBufferBytes <= 0 {
		e.MaxBufferBytes = 256 << 20
	}
	if e.Workers <= 0 {
		e.Workers = 8
	}
	if e.Now == nil {
		e.Now = time.Now
	}
	if e.Log == nil {
		e.Log = slog.Default()
	}
	if e.M == nil {
		e.M = metrics.New()
	}
	if e.buffers == nil {
		e.buffers = map[bufKey]*buffer{}
		e.breakers = map[string]*breaker{}
		e.M.Help("oop_data_export_records_total", "Kafka records read by the data export, by signal and outcome")
		e.M.Help("oop_data_export_bytes_total", "Compressed bytes uploaded to destinations, by signal")
		e.M.Help("oop_data_export_objects_total", "Objects uploaded to destinations, by signal")
		e.M.Help("oop_data_export_upload_errors_total", "Uploads that failed")
		e.M.Help("oop_data_export_dropped_bytes_total", "Raw bytes not exported, by reason")
		e.M.Gauge("oop_data_export_buffer_bytes", func() float64 { return float64(e.buffered.Load()) })
	}
}

// Run polls, buffers and flushes until ctx is done, then flushes and
// commits once more.
func (e *Exporter) Run(ctx context.Context) error {
	e.defaults()
	next := e.Now().Add(e.FlushInterval)
	for ctx.Err() == nil {
		pctx, cancel := context.WithDeadline(ctx, next)
		recs, err := e.Source.Poll(pctx)
		cancel()
		if err != nil && ctx.Err() == nil && !errors.Is(err, context.DeadlineExceeded) {
			e.Log.Warn("poll", "err", err)
		}
		for _, r := range recs {
			e.handle(ctx, r)
		}
		if !e.Now().Before(next) || e.buffered.Load() >= e.MaxBufferBytes {
			e.flushAndCommit(ctx)
			next = e.Now().Add(e.FlushInterval)
		}
	}
	// Shutdown: what is buffered goes out, with a fresh deadline.
	sctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	e.flushAndCommit(sctx)
	return nil
}

func (e *Exporter) records(sig Signal, outcome string) {
	e.M.Inc("oop_data_export_records_total", "signal", string(sig), "outcome", outcome)
}

func (e *Exporter) dropped(reason string, n int) {
	e.M.Add("oop_data_export_dropped_bytes_total", int64(n), "reason", reason)
}

// handle adds one record to its buffers.
func (e *Exporter) handle(ctx context.Context, r Record) {
	sig, ok := Topics[r.Topic]
	if !ok || r.Tenant == "" {
		return
	}
	d, ok := e.Destinations.Lookup(r.Tenant)
	if !ok || !d.Wants(sig) {
		// The common case, kept cheap: no decoding.
		e.records(sig, "skipped")
		return
	}
	if b := e.breakers[r.Tenant]; b != nil && b.open(e.Now()) {
		e.records(sig, "dropped")
		e.dropped("destination_failing", len(r.Value))
		return
	}
	var m *privacy.Masker
	if e.Privacy != nil {
		var err error
		if m, err = e.Privacy(ctx, r.Tenant); err != nil {
			e.records(sig, "dropped")
			e.dropped("privacy_unavailable", len(r.Value))
			e.Log.Warn("data-control policy unavailable: record not exported", "tenant", r.Tenant, "err", err)
			return
		}
	}
	lines, err := Encode(sig, r.Value, m)
	if err != nil {
		e.records(sig, "dropped")
		e.dropped("decode", len(r.Value))
		return
	}
	e.records(sig, "buffered")
	for _, l := range lines {
		k := bufKey{tenant: r.Tenant, signal: sig, env: EnvPartition(l.Env)}
		b := e.buffers[k]
		if b == nil {
			b = newBuffer()
			e.buffers[k] = b
		}
		b.add(l.JSON)
		e.buffered.Add(int64(len(l.JSON)) + 1)
		if b.raw >= e.MaxObjectBytes {
			// One big buffer goes now; the offsets wait for the next full
			// flush, since other buffers still hold earlier records.
			e.flush(ctx, map[bufKey]*buffer{k: b})
			delete(e.buffers, k)
		}
	}
}

func (e *Exporter) flushAndCommit(ctx context.Context) {
	all := e.buffers
	e.buffers = map[bufKey]*buffer{}
	e.flush(ctx, all)
	if err := e.Source.Commit(ctx); err != nil && ctx.Err() == nil {
		e.Log.Warn("commit offsets", "err", err)
	}
}

type upload struct {
	k bufKey
	b *buffer
}

// flush uploads the given buffers in parallel and updates the breakers.
func (e *Exporter) flush(ctx context.Context, bufs map[bufKey]*buffer) {
	if len(bufs) == 0 {
		return
	}
	start := e.Now()
	jobs := make(chan upload)
	type outcome struct {
		k     bufKey
		bytes int64
		err   error
	}
	results := make(chan outcome, len(bufs))
	var wg sync.WaitGroup
	for range min(e.Workers, len(bufs)) {
		wg.Go(func() {
			for u := range jobs {
				_ = u.b.gz.Close()
				d, ok := e.Destinations.Lookup(u.k.tenant)
				if !ok || !d.Wants(u.k.signal) {
					// Turned off since: the buffer is let go.
					e.dropped("disabled", int(u.b.raw))
					results <- outcome{k: u.k, err: errDisabled}
					continue
				}
				key := ObjectKey(d.Prefix, u.k.signal, u.k.env, start, e.Writer, e.seq.Add(1))
				err := e.Uploader.Put(ctx, d, key, u.b.out.Bytes())
				if err != nil {
					e.M.Inc("oop_data_export_upload_errors_total", "signal", string(u.k.signal))
					e.dropped("upload_failed", int(u.b.raw))
				} else {
					e.M.Add("oop_data_export_bytes_total", int64(u.b.out.Len()), "signal", string(u.k.signal))
					e.M.Inc("oop_data_export_objects_total", "signal", string(u.k.signal))
				}
				results <- outcome{k: u.k, bytes: int64(u.b.out.Len()), err: err}
			}
		})
	}
	for k, b := range bufs {
		e.buffered.Add(-(b.raw))
		jobs <- upload{k: k, b: b}
	}
	close(jobs)
	wg.Wait()
	close(results)

	per := map[string]*Result{}
	for o := range results {
		if errors.Is(o.err, errDisabled) {
			continue
		}
		r := per[o.k.tenant]
		if r == nil {
			r = &Result{At: e.Now()}
			per[o.k.tenant] = r
		}
		if o.err != nil {
			r.Err = o.err
			continue
		}
		r.Bytes += o.bytes
		r.Objects++
	}
	for tenant, r := range per {
		if r.Err != nil {
			b := e.breakers[tenant]
			if b == nil {
				b = &breaker{}
				e.breakers[tenant] = b
			}
			b.fail(e.Now())
			e.Log.Warn("data export upload failed", "tenant", tenant, "err", r.Err, "paused_until", b.openUntil)
		} else {
			delete(e.breakers, tenant)
		}
		if e.Report != nil {
			e.Report(tenant, *r)
		}
	}
	e.M.Observe("oop_data_export_flush_seconds", e.Now().Sub(start).Seconds())
}

var errDisabled = errors.New("destination disabled")
