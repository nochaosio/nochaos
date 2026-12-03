package bootstrap

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"log/slog"
	"os"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/dataexport"
	"github.com/nochaosio/nochaos/apps/services/internal/db"
	"github.com/nochaosio/nochaos/apps/services/internal/env"
	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/metrics"
	"github.com/nochaosio/nochaos/apps/services/internal/privacy"
	"github.com/nochaosio/nochaos/apps/services/internal/probes"
	"github.com/nochaosio/nochaos/apps/services/internal/run"
)

// DataExportCipher seals the secret keys of data export destinations:
// DATA_EXPORT_KEY, or a key derived from NOTIFY_KEY when it is unset.
func DataExportCipher(log *slog.Logger) *dataexport.Cipher {
	c, err := dataexport.NewCipher(env.String("DATA_EXPORT_KEY", ""), env.String("NOTIFY_KEY", ""))
	if err != nil {
		run.Fatal(log, "data export key", err)
	}
	if c == nil {
		log.Warn("DATA_EXPORT_KEY and NOTIFY_KEY not set: data export is disabled")
	}
	return c
}

// DataExportUploader is the S3 uploader with the network guard of the
// edition: a self-hosted install may write to its own network (an on-prem
// MinIO), the cloud only to public addresses. The platform's own services
// are refused in both.
func DataExportUploader(log *slog.Logger, x Extensions) *dataexport.S3 {
	deny, err := probes.ParseDenyList(env.String("DATA_EXPORT_DENY_HOSTS", probes.DefaultDenyHosts), env.String("DATA_EXPORT_DENY_CIDRS", ""))
	if err != nil {
		run.Fatal(log, "DATA_EXPORT_DENY_CIDRS", err)
	}
	return dataexport.NewS3(env.Bool("DATA_EXPORT_ALLOW_PRIVATE", !x.Edition.IsCloud()), deny)
}

// DataExport runs the data export service until the process is signalled.
func DataExport(log *slog.Logger, x Extensions) {
	ctx, cancel := run.Context()
	defer cancel()
	defer run.Trace(ctx, log, "data-export")()

	cipher := DataExportCipher(log)
	if cipher == nil {
		run.Fatal(log, "data export", dataexport.ErrNoKey)
	}
	pool := run.Postgres(ctx, log, db.Connect, "postgres://oop:oop@localhost:5432/oop", "connect postgres")
	defer pool.Close()
	if err := db.WaitMigrated(ctx, pool, "057_data_export.sql", 5*time.Minute); err != nil {
		run.Fatal(log, "schema", err)
	}
	st := &dataexport.Store{DB: pool, Cipher: cipher}

	rdb := run.Redis(run.RedisTimeouts{})
	defer rdb.Close()
	// The same data-control policy as tenant-router, from the same mirror.
	masks := privacy.NewCache(func(ctx context.Context, tenant string) ([]byte, error) {
		b, err := rdb.Get(ctx, keys.TenantPrivacy(tenant)).Bytes()
		if errors.Is(err, redis.Nil) {
			return nil, nil
		}
		return b, err
	})

	reg := dataexport.NewRegistry(st, log)
	reg.Failed = func(tenant string, err error) {
		_ = st.Record(ctx, tenant, dataexport.Result{Err: err, At: time.Now()})
	}
	if err := reg.Refresh(ctx); err != nil {
		run.Fatal(log, "load destinations", err)
	}
	go reg.Watch(ctx)
	go func() {
		sub := rdb.Subscribe(ctx, keys.ChanPrivacyChanged, dataexport.ChanChanged)
		defer sub.Close()
		for msg := range sub.Channel() {
			if msg.Channel == dataexport.ChanChanged {
				reg.Reload()
			} else {
				masks.Invalidate(msg.Payload)
			}
		}
	}()

	var topics []string
	if v := env.String("DATA_EXPORT_TOPICS", ""); v != "" {
		topics = strings.Split(v, ",")
	}
	src, err := dataexport.NewKafka(dataexport.KafkaConfig{
		Brokers: strings.Split(env.String("KAFKA_BROKERS", "kafka:9092"), ","),
		Group:   env.String("DATA_EXPORT_GROUP", "oop-data-export"),
		Topics:  topics,
	})
	if err != nil {
		run.Fatal(log, "kafka", err)
	}
	defer src.Close()

	m := metrics.New()
	host, _ := os.Hostname()
	nonce := make([]byte, 2)
	_, _ = rand.Read(nonce)
	up := DataExportUploader(log, x)
	exp := &dataexport.Exporter{
		Source: src, Destinations: reg, Uploader: up, Privacy: masks.Get,
		Report: func(tenant string, r dataexport.Result) {
			rctx, c := context.WithTimeout(context.Background(), 5*time.Second)
			defer c()
			if err := st.Record(rctx, tenant, r); err != nil {
				log.Warn("record data export status", "tenant", tenant, "err", err)
			}
		},
		Writer:         dataexport.WriterID(env.String("POD_NAME", host), hex.EncodeToString(nonce)),
		FlushInterval:  env.Duration("DATA_EXPORT_FLUSH_INTERVAL", time.Minute),
		MaxObjectBytes: int64(env.Int("DATA_EXPORT_MAX_OBJECT_MIB", 64)) << 20,
		MaxBufferBytes: int64(env.Int("DATA_EXPORT_MAX_BUFFER_MIB", 256)) << 20,
		Workers:        env.Int("DATA_EXPORT_WORKERS", 8),
		Log:            log, M: m,
	}
	m.Gauge("oop_data_export_destinations", func() float64 { return float64(reg.Len()) })
	log.Info("data export started", "destinations", reg.Len(), "writer", exp.Writer, "allow_private", up.Guard.AllowPrivate)

	mux := run.Mux(m)
	go func() {
		if err := run.Serve(ctx, log, env.String("LISTEN", ":8095"), mux); err != nil {
			log.Error("serve", "err", err)
		}
	}()
	if err := exp.Run(ctx); err != nil {
		run.Fatal(log, "data export", err)
	}
}
