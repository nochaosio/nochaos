// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package apikeyauthextension // import "github.com/nochaosio/nochaos/editions/collector/extension/apikeyauthextension"

import (
	"context"
	"time"

	"go.opentelemetry.io/collector/component"
	"go.opentelemetry.io/collector/extension"

	"github.com/nochaosio/nochaos/editions/collector/extension/apikeyauthextension/internal/metadata"
)

// NewFactory returns the factory of the API key authenticator.
func NewFactory() extension.Factory {
	return extension.NewFactory(metadata.Type, createDefaultConfig, create, metadata.ExtensionStability)
}

func createDefaultConfig() component.Config {
	return &Config{
		Header:         "authorization",
		ReloadInterval: 30 * time.Second,
	}
}

func create(_ context.Context, set extension.Settings, cfg component.Config) (extension.Extension, error) {
	return newAPIKeyAuth(cfg.(*Config), set.Logger), nil
}
