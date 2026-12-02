package objstore

import (
	"bytes"
	"compress/gzip"
	"context"
	"fmt"
	"io"
	"strings"
	"sync"
)

// Memory is an in-process Store for tests and for running the collector
// without object storage (every method behaves like the S3 client).
type Memory struct {
	mu      sync.Mutex
	objects map[string][]byte // gzipped bodies
	// Fail, when set, is returned by every write: tests use it to check the
	// write ordering (chunk before index).
	Fail error
}

func NewMemory() *Memory { return &Memory{objects: map[string][]byte{}} }

func (m *Memory) PutChunk(_ context.Context, key string, eventsJSON []byte, _ ChunkMeta) (int64, error) {
	if m.Fail != nil {
		return 0, m.Fail
	}
	gz, err := Gzip(eventsJSON)
	if err != nil {
		return 0, err
	}
	m.mu.Lock()
	m.objects[key] = gz
	m.mu.Unlock()
	return int64(len(gz)), nil
}

func (m *Memory) OpenChunkRaw(_ context.Context, key string) (io.ReadCloser, int64, error) {
	m.mu.Lock()
	b, ok := m.objects[key]
	m.mu.Unlock()
	if !ok {
		return nil, 0, fmt.Errorf("%w: %s", ErrNotFound, key)
	}
	return io.NopCloser(bytes.NewReader(b)), int64(len(b)), nil
}

func (m *Memory) OpenChunk(ctx context.Context, key string) (io.ReadCloser, error) {
	raw, _, err := m.OpenChunkRaw(ctx, key)
	if err != nil {
		return nil, err
	}
	zr, err := gzip.NewReader(raw)
	if err != nil {
		return nil, err
	}
	return zr, nil
}

func (m *Memory) DeletePrefix(_ context.Context, prefix string) (int, error) {
	if prefix == "" {
		return 0, fmt.Errorf("objstore: refusing to delete an empty prefix")
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	n := 0
	for k := range m.objects {
		if strings.HasPrefix(k, prefix) {
			delete(m.objects, k)
			n++
		}
	}
	return n, nil
}

func (m *Memory) Ping(context.Context) error { return nil }

// Keys lists the stored keys, for assertions.
func (m *Memory) Keys() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]string, 0, len(m.objects))
	for k := range m.objects {
		out = append(out, k)
	}
	return out
}
