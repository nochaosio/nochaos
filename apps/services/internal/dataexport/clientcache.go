package dataexport

import (
	"sync"
	"time"

	"github.com/minio/minio-go/v7"
)

// clientCache keeps one S3 client per organization, rebuilt when its
// destination changes (UpdatedAt or the fields a client is made of).
type clientCache struct {
	mu sync.Mutex
	m  map[string]cachedClient
}

type cachedClient struct {
	version string
	c       *minio.Client
}

func clientVersion(d Destination) string {
	return d.UpdatedAt.UTC().Format(time.RFC3339Nano) + "\x00" + d.Endpoint + "\x00" + d.Region + "\x00" + d.AccessKeyID + "\x00" + d.SecretKey +
		map[bool]string{true: "\x00tls", false: "\x00plain"}[d.UseTLS] + map[bool]string{true: "\x00path", false: "\x00vhost"}[d.PathStyle]
}

func (c *clientCache) get(d Destination, mk func() (*minio.Client, error)) (*minio.Client, error) {
	v := clientVersion(d)
	c.mu.Lock()
	defer c.mu.Unlock()
	if hit, ok := c.m[d.TenantID]; ok && hit.version == v {
		return hit.c, nil
	}
	cl, err := mk()
	if err != nil {
		return nil, err
	}
	if c.m == nil {
		c.m = map[string]cachedClient{}
	}
	// The tenant id is "" for an unsaved destination (the API's test):
	// never cache those.
	if d.TenantID != "" {
		c.m[d.TenantID] = cachedClient{version: v, c: cl}
	}
	return cl, nil
}
