package dataexport

import (
	"context"
	"errors"
	"strings"

	"github.com/twmb/franz-go/pkg/kgo"
)

// HeaderTenant is the Kafka header the collectors stamp on every OTLP
// record (include_metadata_keys: [x-tenant-id]).
const HeaderTenant = "x-tenant-id"

// Kafka is the Source over the platform's topics, in its own consumer group
// (oop-data-export): the router and the Flink jobs never notice it.
type Kafka struct {
	cl  *kgo.Client
	max int
}

// KafkaConfig is how to reach the brokers.
type KafkaConfig struct {
	Brokers []string
	Group   string   // oop-data-export
	Topics  []string // the keys of Topics by default
	// MaxPollRecords bounds one Poll.
	MaxPollRecords int
}

// NewKafka joins the consumer group. A new group starts at the end of the
// topics: the export begins now, it does not replay the retention.
func NewKafka(cfg KafkaConfig) (*Kafka, error) {
	if len(cfg.Brokers) == 0 {
		return nil, errors.New("KAFKA_BROKERS is required")
	}
	if cfg.Group == "" {
		cfg.Group = "oop-data-export"
	}
	if len(cfg.Topics) == 0 {
		for t := range Topics {
			cfg.Topics = append(cfg.Topics, t)
		}
	}
	if cfg.MaxPollRecords <= 0 {
		cfg.MaxPollRecords = 1000
	}
	cl, err := kgo.NewClient(
		kgo.SeedBrokers(cfg.Brokers...),
		kgo.ConsumerGroup(cfg.Group),
		kgo.ConsumeTopics(cfg.Topics...),
		kgo.ConsumeResetOffset(kgo.NewOffset().AtEnd()),
		// Offsets are committed by the exporter, after the upload.
		kgo.DisableAutoCommit(),
		// On a rebalance the uncommitted records of a lost partition are
		// exported again by its new owner: at least once, never a gap.
		kgo.FetchMaxBytes(64<<20),
		kgo.ClientID("nochaos-data-export"),
	)
	if err != nil {
		return nil, err
	}
	return &Kafka{cl: cl, max: cfg.MaxPollRecords}, nil
}

// Ping checks the brokers answer.
func (k *Kafka) Ping(ctx context.Context) error { return k.cl.Ping(ctx) }

// Close leaves the group.
func (k *Kafka) Close() { k.cl.Close() }

// Poll implements Source.
func (k *Kafka) Poll(ctx context.Context) ([]Record, error) {
	fs := k.cl.PollRecords(ctx, k.max)
	var errs []error
	fs.EachError(func(_ string, _ int32, err error) {
		if !errors.Is(err, context.DeadlineExceeded) && !errors.Is(err, context.Canceled) {
			errs = append(errs, err)
		}
	})
	var out []Record
	fs.EachRecord(func(r *kgo.Record) {
		tenant := ""
		for _, h := range r.Headers {
			if strings.EqualFold(h.Key, HeaderTenant) {
				tenant = string(h.Value)
				break
			}
		}
		if tenant == "" { // events.raw is keyed by tenant_id
			tenant = string(r.Key)
		}
		out = append(out, Record{Topic: r.Topic, Tenant: tenant, Value: r.Value})
	})
	return out, errors.Join(errs...)
}

// Commit implements Source.
func (k *Kafka) Commit(ctx context.Context) error { return k.cl.CommitUncommittedOffsets(ctx) }
