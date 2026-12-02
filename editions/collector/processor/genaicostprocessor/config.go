// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package genaicostprocessor // import "github.com/nochaosio/nochaos/editions/collector/processor/genaicostprocessor"

import (
	"errors"
	"fmt"

	"go.opentelemetry.io/collector/component"

	"github.com/nochaosio/nochaos/editions/collector/processor/genaicostprocessor/internal/pricing"
)

// Config defines how GenAI spans are priced.
type Config struct {
	// BuiltinPrices enables the public list prices shipped with the processor.
	BuiltinPrices bool `mapstructure:"builtin_prices"`
	// Prices add models or replace list prices, per million tokens in USD.
	Prices []PriceConfig `mapstructure:"prices"`
	// CostAttribute is the span attribute that receives the cost in USD.
	CostAttribute string `mapstructure:"cost_attribute"`
}

// PriceConfig is the price of a model, or of every model id starting with it.
type PriceConfig struct {
	Model      string   `mapstructure:"model"`
	Provider   string   `mapstructure:"provider"`
	Input      float64  `mapstructure:"input"`
	Output     float64  `mapstructure:"output"`
	CacheRead  *float64 `mapstructure:"cache_read"`
	CacheWrite *float64 `mapstructure:"cache_write"`
}

var _ component.Config = (*Config)(nil)

// Validate checks the configuration when the collector starts.
func (cfg *Config) Validate() error {
	var errs []error
	if cfg.CostAttribute == "" {
		errs = append(errs, errors.New("cost_attribute must not be empty"))
	}
	if !cfg.BuiltinPrices && len(cfg.Prices) == 0 {
		errs = append(errs, errors.New("no prices: enable builtin_prices or list prices"))
	}
	for _, p := range cfg.Prices {
		if p.Model == "" {
			errs = append(errs, errors.New("prices: model must not be empty"))
		}
		if p.Input < 0 || p.Output < 0 || negative(p.CacheRead) || negative(p.CacheWrite) {
			errs = append(errs, fmt.Errorf("prices: model %q has a negative price", p.Model))
		}
	}
	return errors.Join(errs...)
}

func negative(v *float64) bool { return v != nil && *v < 0 }

func (cfg *Config) catalog() pricing.Catalog {
	overrides := make([]pricing.Price, len(cfg.Prices))
	for i, p := range cfg.Prices {
		overrides[i] = pricing.Price{
			Model:      p.Model,
			Provider:   p.Provider,
			Input:      p.Input,
			Output:     p.Output,
			CacheRead:  p.CacheRead,
			CacheWrite: p.CacheWrite,
		}
	}
	return pricing.NewCatalog(overrides, cfg.BuiltinPrices)
}
