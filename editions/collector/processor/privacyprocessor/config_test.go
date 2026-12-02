// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package privacyprocessor

import (
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.opentelemetry.io/collector/component"
	"go.opentelemetry.io/collector/confmap"
	"go.opentelemetry.io/collector/confmap/confmaptest"

	"github.com/nochaosio/nochaos/editions/collector/processor/privacyprocessor/internal/metadata"
	"github.com/nochaosio/nochaos/editions/collector/processor/privacyprocessor/internal/redact"
)

func TestLoadConfig(t *testing.T) {
	tests := []struct {
		id      component.ID
		want    *Config
		wantErr string
	}{
		{
			id:   component.NewID(metadata.Type),
			want: createDefaultConfig().(*Config),
		},
		{
			id: component.NewIDWithName(metadata.Type, "custom"),
			want: &Config{
				Rules: []RuleConfig{
					{Name: "email", Detector: redact.Email, Action: redact.Hash},
					{Name: "customer_id", Detector: redact.Custom, Pattern: "cust-[0-9]{6}", Action: redact.Mask},
				},
				DropAttributes: []string{"http.request.header.cookie"},
				HashKey:        "s3cr3t",
			},
		},
		{id: component.NewIDWithName(metadata.Type, "missing_hash_key"), wantErr: "hash_key is required"},
		{id: component.NewIDWithName(metadata.Type, "bad_pattern"), wantErr: "missing closing"},
		{id: component.NewIDWithName(metadata.Type, "unknown_detector"), wantErr: "unknown detector"},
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
