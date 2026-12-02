// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package genaicostprocessor

import (
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.opentelemetry.io/collector/component"
	"go.opentelemetry.io/collector/confmap"
	"go.opentelemetry.io/collector/confmap/confmaptest"

	"github.com/nochaosio/nochaos/editions/collector/processor/genaicostprocessor/internal/metadata"
)

func TestLoadConfig(t *testing.T) {
	cacheRead := 0.05
	tests := []struct {
		id      component.ID
		want    *Config
		wantErr string
	}{
		{id: component.NewID(metadata.Type), want: createDefaultConfig().(*Config)},
		{
			id: component.NewIDWithName(metadata.Type, "custom"),
			want: &Config{
				CostAttribute: "llm.cost_usd",
				Prices: []PriceConfig{
					{Model: "llama-3-70b", Provider: "self-hosted", Input: 0.5, Output: 0.7, CacheRead: &cacheRead},
				},
			},
		},
		{id: component.NewIDWithName(metadata.Type, "no_prices"), wantErr: "no prices"},
		{id: component.NewIDWithName(metadata.Type, "negative"), wantErr: "negative price"},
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
