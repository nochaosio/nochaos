package dataexport

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"

	"github.com/nochaosio/nochaos/apps/services/internal/probes"
)

// Uploader writes objects into destinations. S3 is the real one; tests use
// a fake.
type Uploader interface {
	Put(ctx context.Context, d Destination, key string, body []byte) error
	// Test writes and deletes TestKey, to prove the credentials may write.
	Test(ctx context.Context, d Destination) error
}

// S3 is the Uploader for AWS S3 and S3-compatible stores (MinIO, R2, B2,
// Ceph, Garage, Wasabi...). Every connection goes through Guard: the
// endpoint is typed by a user and the service runs inside the platform.
type S3 struct {
	Guard probes.Guard
	// Timeout bounds one upload, retries included. A destination that does
	// not answer in time costs one flush, never more.
	Timeout time.Duration

	cache clientCache
	// testTransport replaces the guarded transport in this package's tests,
	// which talk to a server on the loopback.
	testTransport http.RoundTripper
}

// NewS3 returns an S3 uploader. allowPrivate lets a self-hosted install
// write to a bucket on its own network (an on-prem MinIO); the cloud never
// does. deny keeps the platform's own services out of reach either way.
func NewS3(allowPrivate bool, deny *probes.DenyList) *S3 {
	return &S3{Guard: probes.Guard{AllowPrivate: allowPrivate, Deny: deny}, Timeout: 60 * time.Second}
}

func (s *S3) transport() http.RoundTripper {
	if s.testTransport != nil {
		return s.testTransport
	}
	d := s.Guard.Dialer(10 * time.Second)
	d.KeepAlive = 30 * time.Second
	return &http.Transport{
		Proxy:                 nil, // a proxy would dial for us and skip the guard
		DialContext:           d.DialContext,
		TLSHandshakeTimeout:   10 * time.Second,
		ResponseHeaderTimeout: 30 * time.Second,
		ExpectContinueTimeout: time.Second,
		MaxIdleConnsPerHost:   4,
		IdleConnTimeout:       90 * time.Second,
		ForceAttemptHTTP2:     true,
	}
}

func (s *S3) client(d Destination) (*minio.Client, error) {
	return s.cache.get(d, func() (*minio.Client, error) {
		lookup := minio.BucketLookupAuto
		if d.PathStyle {
			lookup = minio.BucketLookupPath
		}
		return minio.New(d.Endpoint, &minio.Options{
			Creds:        credentials.NewStaticV4(d.AccessKeyID, d.SecretKey, ""),
			Secure:       d.UseTLS,
			Region:       d.Region,
			BucketLookup: lookup,
			Transport:    s.transport(),
			MaxRetries:   2,
		})
	})
}

// Put uploads one gzipped JSON Lines object.
func (s *S3) Put(ctx context.Context, d Destination, key string, body []byte) error {
	c, err := s.client(d)
	if err != nil {
		return cleanErr(err)
	}
	ctx, cancel := context.WithTimeout(ctx, s.Timeout)
	defer cancel()
	_, err = c.PutObject(ctx, d.Bucket, key, bytes.NewReader(body), int64(len(body)), minio.PutObjectOptions{
		ContentType:     "application/x-ndjson",
		ContentEncoding: "gzip",
		UserMetadata:    map[string]string{"producer": "nochaos", "format": "otlp-json-lines"},
		// One part: objects are bounded by MaxObjectBytes, far below 5 GiB.
		DisableMultipart: true,
	})
	return cleanErr(err)
}

// Test writes and deletes the connection-test object. A refused delete is
// not a failure: a write-only policy is the recommended one.
func (s *S3) Test(ctx context.Context, d Destination) error {
	c, err := s.client(d)
	if err != nil {
		return cleanErr(err)
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	body := []byte("nochaos data export connection test " + time.Now().UTC().Format(time.RFC3339) + "\n")
	key := TestKey(d.Prefix)
	if _, err := c.PutObject(ctx, d.Bucket, key, bytes.NewReader(body), int64(len(body)), minio.PutObjectOptions{ContentType: "text/plain", DisableMultipart: true}); err != nil {
		return cleanErr(err)
	}
	_ = c.RemoveObject(ctx, d.Bucket, key, minio.RemoveObjectOptions{})
	return nil
}

// cleanErr keeps what helps the user (S3 code and message, a network
// error's kind) and drops request details that could carry a signature.
func cleanErr(err error) error {
	if err == nil {
		return nil
	}
	if r := minio.ToErrorResponse(err); r.Code != "" {
		msg := r.Code
		if r.Message != "" {
			msg += ": " + r.Message
		}
		return errors.New(msg)
	}
	var ne net.Error
	switch {
	case errors.Is(err, probes.ErrBlocked):
		return errors.New("endpoint resolves to a private or reserved address, which this platform does not reach")
	case errors.Is(err, context.DeadlineExceeded):
		return errors.New("timeout: the endpoint did not answer in time")
	case errors.As(err, &ne) && ne.Timeout():
		return errors.New("timeout: the endpoint did not answer in time")
	}
	msg := err.Error()
	if i := strings.Index(msg, "?"); i >= 0 { // never a presigned query string
		msg = msg[:i]
	}
	if len(msg) > 300 {
		msg = msg[:300]
	}
	return fmt.Errorf("%s", msg)
}
