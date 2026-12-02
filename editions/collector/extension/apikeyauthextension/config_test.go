// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package apikeyauthextension

import (
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.opentelemetry.io/collector/component"
	"go.opentelemetry.io/collector/confmap"
	"go.opentelemetry.io/collector/confmap/confmaptest"

	"github.com/nochaosio/nochaos/editions/collector/extension/apikeyauthextension/internal/metadata"
)

const testHash = "f186d3c529bfd21061b1f15224e6f6f426374198c8f8753f9aadc4caef9afe13"

func TestLoadConfig(t *testing.T) {
	tests := []struct {
		id      component.ID
		want    *Config
		wantErr string
	}{
		{
			id: component.NewID(metadata.Type),
			want: &Config{
				Header:         "authorization",
				ReloadInterval: 30 * time.Second,
				Keys: []KeyConfig{{
					Name:       "checkout-production",
					SHA256:     testHash,
					Attributes: map[string]string{"environment": "production"},
				}},
			},
		},
		{
			id:   component.NewIDWithName(metadata.Type, "file"),
			want: &Config{Header: "authorization", KeysFile: "testdata/keys.yaml"},
		},
		{id: component.NewIDWithName(metadata.Type, "empty"), wantErr: "configure keys, keys_file or both"},
		{id: component.NewIDWithName(metadata.Type, "bad_hash"), wantErr: "64 lowercase hex"},
	}

	cm, err := confmaptest.LoadConf(filepath.Join("testdata", "config.yaml"))
	require.NoError(t, err)

	for _, tt := range tests {
		t.Run(tt.id.String(), func(t *testing.T) {
			cfg := NewFactory().CreateDefaultConfig()
			sub, err := cm.Sub(tt.id.String())
			require.NoError(t, err)
			require.NoError(t, sub.Unmarshal(cfg))

			err = confmap.Validate(cfg)
			if tt.wantErr != "" {
				assert.ErrorContains(t, err, tt.wantErr)
				return
			}
			require.NoError(t, err)
			assert.Equal(t, tt.want, cfg)
		})
	}
}
