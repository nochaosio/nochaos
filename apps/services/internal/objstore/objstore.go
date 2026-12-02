// Package objstore is the S3 side of session replay: the gzipped rrweb
// chunks of every session live in a bucket (Garage in the cluster and in
// make dev), under one prefix per tenant and UTC day, so retention is a
// prefix delete and a tenant never shares a prefix with another.
//
// Only the rum-collector writes here; the API reads chunks for playback
// and deletes expired days. PostgreSQL (package rumstore) is the record of
// what exists: a chunk the index does not reference is garbage.
package objstore

import (
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strconv"
	"sync"
	"time"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

// ErrNotFound is returned when an object does not exist.
var ErrNotFound = errors.New("objstore: object not found")

// DateLayout is the UTC day partition format used in keys.
const DateLayout = "2006-01-02"

// Store is what the collector and the API need from object storage. The
// S3 implementation is Client; Memory is the in-process one for tests.
type Store interface {
	// PutChunk stores one gzipped batch of rrweb events and returns its size.
	PutChunk(ctx context.Context, key string, eventsJSON []byte, meta ChunkMeta) (int64, error)
	// OpenChunk returns a reader over a chunk's decompressed JSON.
	OpenChunk(ctx context.Context, key string) (io.ReadCloser, error)
	// OpenChunkRaw returns the still-compressed bytes and their size.
	OpenChunkRaw(ctx context.Context, key string) (io.ReadCloser, int64, error)
	// DeletePrefix removes every object under a prefix; returns how many.
	DeletePrefix(ctx context.Context, prefix string) (int, error)
	// Ping verifies connectivity and credentials.
	Ping(ctx context.Context) error
}

// ChunkMeta travels as object metadata, so a consumer can plan a fetch from
// a LIST result alone, without opening bodies.
type ChunkMeta struct {
	SessionID string
	Seq       int
	Events    int
	StartTS   int64
	EndTS     int64
}

// Config is the S3 connection, from S3_* variables.
type Config struct {
	Endpoint  string // host:port, no scheme
	AccessKey string
	SecretKey string
	Bucket    string
	Region    string
	UseSSL    bool
	// CreateBucket makes the bucket on start when it is missing (make dev).
	CreateBucket bool
}

// Client is the S3-backed Store.
type Client struct {
	c      *minio.Client
	bucket string
}

// New connects to the object store and, when configured, creates the bucket.
func New(ctx context.Context, cfg Config) (*Client, error) {
	if cfg.Endpoint == "" || cfg.Bucket == "" {
		return nil, errors.New("objstore: endpoint and bucket are required")
	}
	c, err := minio.New(cfg.Endpoint, &minio.Options{
		Creds:        credentials.NewStaticV4(cfg.AccessKey, cfg.SecretKey, ""),
		Secure:       cfg.UseSSL,
		Region:       cfg.Region,
		BucketLookup: minio.BucketLookupPath, // Garage and MinIO both serve path style
	})
	if err != nil {
		return nil, fmt.Errorf("objstore: connect: %w", err)
	}
	s := &Client{c: c, bucket: cfg.Bucket}
	if cfg.CreateBucket {
		// The store may still be starting (make dev brings everything up at
		// once): keep trying for a while instead of failing the process.
		deadline := time.Now().Add(2 * time.Minute)
		for {
			err := s.ensureBucket(ctx, cfg.Region)
			if err == nil {
				break
			}
			if time.Now().After(deadline) {
				return nil, err
			}
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-time.After(2 * time.Second):
			}
		}
	}
	return s, nil
}

func (s *Client) ensureBucket(ctx context.Context, region string) error {
	exists, err := s.c.BucketExists(ctx, s.bucket)
	if err != nil {
		return fmt.Errorf("objstore: check bucket %q: %w", s.bucket, err)
	}
	if exists {
		return nil
	}
	if err := s.c.MakeBucket(ctx, s.bucket, minio.MakeBucketOptions{Region: region}); err != nil {
		// A concurrent replica may have won the race; that is fine.
		if ok, err2 := s.c.BucketExists(ctx, s.bucket); err2 != nil || !ok {
			return fmt.Errorf("objstore: create bucket %q: %w", s.bucket, err)
		}
	}
	return nil
}

// Ping verifies connectivity and credentials, for readiness.
func (s *Client) Ping(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	ok, err := s.c.BucketExists(ctx, s.bucket)
	if err != nil {
		return fmt.Errorf("objstore: ping: %w", err)
	}
	if !ok {
		return fmt.Errorf("objstore: bucket %q does not exist", s.bucket)
	}
	return nil
}

// Gzip compresses an event array at the fastest level: chunks are written
// once and read a handful of times, and ingest CPU is the scarce resource.
func Gzip(eventsJSON []byte) ([]byte, error) {
	var buf bytes.Buffer
	zw := gzipWriters.Get().(*gzip.Writer)
	defer gzipWriters.Put(zw)
	zw.Reset(&buf)
	if _, err := zw.Write(eventsJSON); err != nil {
		return nil, err
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

var gzipWriters = sync.Pool{New: func() any {
	zw, _ := gzip.NewWriterLevel(nil, gzip.BestSpeed) // fails only on an invalid level
	return zw
}}

func (s *Client) PutChunk(ctx context.Context, key string, eventsJSON []byte, meta ChunkMeta) (int64, error) {
	gz, err := Gzip(eventsJSON)
	if err != nil {
		return 0, fmt.Errorf("objstore: gzip: %w", err)
	}
	info, err := s.c.PutObject(ctx, s.bucket, key, bytes.NewReader(gz), int64(len(gz)), minio.PutObjectOptions{
		ContentType: "application/json", ContentEncoding: "gzip",
		UserMetadata: map[string]string{
			"schema": strconv.Itoa(1), "session-id": meta.SessionID, "seq": strconv.Itoa(meta.Seq),
			"events": strconv.Itoa(meta.Events), "start-ts": strconv.FormatInt(meta.StartTS, 10), "end-ts": strconv.FormatInt(meta.EndTS, 10),
		},
	})
	if err != nil {
		return 0, fmt.Errorf("objstore: put %s: %w", key, err)
	}
	return info.Size, nil
}

func (s *Client) OpenChunk(ctx context.Context, key string) (io.ReadCloser, error) {
	obj, size, err := s.OpenChunkRaw(ctx, key)
	if err != nil {
		return nil, err
	}
	_ = size
	zr, err := gzip.NewReader(obj)
	if err != nil {
		obj.Close()
		return nil, fmt.Errorf("objstore: gunzip %s: %w", key, err)
	}
	return &chunkReader{Reader: zr, closers: []io.Closer{zr, obj}}, nil
}

func (s *Client) OpenChunkRaw(ctx context.Context, key string) (io.ReadCloser, int64, error) {
	obj, err := s.c.GetObject(ctx, s.bucket, key, minio.GetObjectOptions{})
	if err != nil {
		return nil, 0, fmt.Errorf("objstore: get %s: %w", key, err)
	}
	// GetObject is lazy: errors surface on first read, so Stat turns a
	// missing chunk into ErrNotFound before the caller starts streaming.
	stat, err := obj.Stat()
	if err != nil {
		obj.Close()
		if isNotFound(err) {
			return nil, 0, fmt.Errorf("%w: %s", ErrNotFound, key)
		}
		return nil, 0, fmt.Errorf("objstore: stat %s: %w", key, err)
	}
	return obj, stat.Size, nil
}

type chunkReader struct {
	io.Reader
	closers []io.Closer
}

func (c *chunkReader) Close() error {
	var first error
	for _, cl := range c.closers {
		if err := cl.Close(); err != nil && first == nil {
			first = err
		}
	}
	return first
}

// DeletePrefix removes every object under a prefix. Retention always
// deletes whole day partitions, so this is bounded and never a bucket scan.
func (s *Client) DeletePrefix(ctx context.Context, prefix string) (int, error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	if prefix == "" {
		return 0, errors.New("objstore: refusing to delete an empty prefix")
	}
	// Propagate listing errors; never report an inaccessible bucket as empty.
	versioning, err := s.c.GetBucketVersioning(ctx, s.bucket)
	if err != nil {
		return 0, fmt.Errorf("objstore: verify bucket versioning: %w", err)
	}
	objects := s.c.ListObjects(ctx, s.bucket, minio.ListObjectsOptions{Prefix: prefix, Recursive: true, WithVersions: versioning.Status != ""})
	count := 0
	for obj := range objects {
		if obj.Err != nil {
			return count, fmt.Errorf("objstore: list for deletion: %w", obj.Err)
		}
		if err := s.c.RemoveObject(ctx, s.bucket, obj.Key, minio.RemoveObjectOptions{VersionID: obj.VersionID}); err != nil {
			return count, err
		}
		count++
	}
	if err := ctx.Err(); err != nil {
		return count, err
	}
	return count, nil
}

func isNotFound(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, ErrNotFound) {
		return true
	}
	resp := minio.ToErrorResponse(err)
	return resp.Code == "NoSuchKey" || resp.Code == "NoSuchBucket" || resp.StatusCode == 404
}

// IsNotFound reports whether err means "the object is not there".
func IsNotFound(err error) bool { return isNotFound(err) }

var tenantRe = regexp.MustCompile(`^[a-z][a-z0-9]{7}$`)
var idRe = regexp.MustCompile(`^[A-Za-z0-9_-]{8,64}$`)

// ValidateKeyParts guards every identifier interpolated into a key. Without
// it a crafted session id could escape its prefix and read another
// tenant's data.
func ValidateKeyParts(tenant, sessionID string) error {
	if !tenantRe.MatchString(tenant) {
		return fmt.Errorf("objstore: invalid tenant id %q", tenant)
	}
	if !idRe.MatchString(sessionID) {
		return fmt.Errorf("objstore: invalid session id %q", sessionID)
	}
	return nil
}

// DayPrefix holds every session of one tenant that started on one UTC day.
// The date comes from the session's start, never from the ingest time, so
// a session that spans midnight stays in one partition.
func DayPrefix(tenant string, day time.Time) string {
	t := day.UTC()
	return fmt.Sprintf("tenants/%s/%04d/%02d/%02d/", tenant, t.Year(), int(t.Month()), t.Day())
}

// TenantPrefix holds everything a tenant ever recorded.
func TenantPrefix(tenant string) string { return "tenants/" + tenant + "/" }

// SessionPrefix holds everything about one session.
func SessionPrefix(tenant, sessionID string, startedAt time.Time) string {
	return DayPrefix(tenant, startedAt) + sessionID + "/"
}

// ChunkKey is the key of one event chunk. The sequence is zero-padded so
// lexicographic order equals chronological order.
func ChunkKey(tenant, sessionID string, startedAt time.Time, seq int) string {
	return fmt.Sprintf("%schunks/%06d.json.gz", SessionPrefix(tenant, sessionID, startedAt), seq)
}
