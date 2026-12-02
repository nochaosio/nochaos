// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package apikeyauthextension

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.opentelemetry.io/collector/client"
	"go.opentelemetry.io/collector/component/componenttest"
	"go.uber.org/zap"
)

func startAuth(t *testing.T, cfg *Config) *apiKeyAuth {
	t.Helper()
	a := newAPIKeyAuth(cfg, zap.NewNop())
	require.NoError(t, a.Start(context.Background(), componenttest.NewNopHost()))
	t.Cleanup(func() { require.NoError(t, a.Shutdown(context.Background())) })
	return a
}

func TestAuthenticate(t *testing.T) {
	a := startAuth(t, &Config{
		Header: "authorization",
		Keys: []KeyConfig{{
			Name:       "checkout",
			SHA256:     hashKey("oma_test"),
			Attributes: map[string]string{"environment": "production"},
		}},
	})

	tests := []struct {
		name    string
		sources map[string][]string
		wantErr error
	}{
		{"grpc metadata", map[string][]string{"authorization": {"Bearer oma_test"}}, nil},
		{"http header", map[string][]string{"Authorization": {"bearer oma_test"}}, nil},
		{"url encoded space", map[string][]string{"authorization": {"Bearer%20oma_test"}}, nil},
		{"missing header", map[string][]string{}, errMissingKey},
		{"other scheme", map[string][]string{"authorization": {"Basic b21hOnRlc3Q="}}, errMissingKey},
		{"unknown key", map[string][]string{"authorization": {"Bearer oma_other"}}, errInvalidKey},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ctx, err := a.Authenticate(context.Background(), tt.sources)
			if tt.wantErr != nil {
				assert.ErrorIs(t, err, tt.wantErr)
				return
			}
			require.NoError(t, err)
			auth := client.FromContext(ctx).Auth
			assert.Equal(t, "checkout", auth.GetAttribute("api_key.name"))
			assert.Equal(t, "production", auth.GetAttribute("environment"))
			assert.Nil(t, auth.GetAttribute("unknown"))
			assert.ElementsMatch(t, []string{"api_key.name", "environment"}, auth.GetAttributeNames())
		})
	}
}

func TestKeysFileReload(t *testing.T) {
	path := filepath.Join(t.TempDir(), "keys.yaml")
	writeKeys(t, path, "first", hashKey("oma_first"))
	a := startAuth(t, &Config{Header: "authorization", KeysFile: path, ReloadInterval: 10 * time.Millisecond})

	_, err := a.Authenticate(context.Background(), bearer("oma_first"))
	require.NoError(t, err)

	future := time.Now().Add(time.Second)
	writeKeys(t, path, "second", hashKey("oma_second"))
	require.NoError(t, os.Chtimes(path, future, future))

	assert.Eventually(t, func() bool {
		_, err := a.Authenticate(context.Background(), bearer("oma_second"))
		return err == nil
	}, 2*time.Second, 10*time.Millisecond)
	_, err = a.Authenticate(context.Background(), bearer("oma_first"))
	assert.ErrorIs(t, err, errInvalidKey)
}

func TestBrokenKeysFileKeepsPreviousKeys(t *testing.T) {
	path := filepath.Join(t.TempDir(), "keys.yaml")
	writeKeys(t, path, "first", hashKey("oma_first"))
	a := startAuth(t, &Config{Header: "authorization", KeysFile: path})

	require.NoError(t, os.WriteFile(path, []byte("keys: [not, valid"), 0o600))
	require.Error(t, a.load())

	_, err := a.Authenticate(context.Background(), bearer("oma_first"))
	assert.NoError(t, err)
}

func TestStartFailsWithoutKeysFile(t *testing.T) {
	a := newAPIKeyAuth(&Config{Header: "authorization", KeysFile: "testdata/missing.yaml"}, zap.NewNop())
	assert.Error(t, a.Start(context.Background(), componenttest.NewNopHost()))
}

func TestDuplicateHashIsRejected(t *testing.T) {
	h := hashKey("oma_same")
	_, err := newKeySet([]KeyConfig{{Name: "a", SHA256: h}}, []KeyConfig{{Name: "b", SHA256: h}})
	assert.ErrorContains(t, err, "same hash")
}

func bearer(key string) map[string][]string {
	return map[string][]string{"authorization": {"Bearer " + key}}
}

func writeKeys(t *testing.T, path, name, hash string) {
	t.Helper()
	content := "keys:\n  - name: " + name + "\n    sha256: " + hash + "\n"
	require.NoError(t, os.WriteFile(path, []byte(content), 0o600))
}
