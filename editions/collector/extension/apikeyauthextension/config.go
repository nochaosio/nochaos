// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package apikeyauthextension // import "github.com/nochaosio/nochaos/editions/collector/extension/apikeyauthextension"

import (
	"errors"
	"fmt"
	"time"

	"go.opentelemetry.io/collector/component"
)

// Config defines which API keys are accepted.
type Config struct {
	// Header carries the key as "Bearer <key>".
	Header string `mapstructure:"header"`
	// Keys are accepted in addition to the ones in KeysFile.
	Keys []KeyConfig `mapstructure:"keys"`
	// KeysFile is a YAML file with a "keys" list in the same format as Keys.
	KeysFile string `mapstructure:"keys_file"`
	// ReloadInterval is how often KeysFile is checked for changes; 0 disables it.
	ReloadInterval time.Duration `mapstructure:"reload_interval"`
}

// KeyConfig is one accepted key. Only its SHA-256 is configured, never the key.
type KeyConfig struct {
	Name   string `mapstructure:"name" yaml:"name"`
	SHA256 string `mapstructure:"sha256" yaml:"sha256"`
	// Attributes are exposed to the pipeline as auth.<name>, for example to
	// stamp deployment.environment.name with the attributes processor.
	Attributes map[string]string `mapstructure:"attributes" yaml:"attributes"`
}

var _ component.Config = (*Config)(nil)

// Validate checks the configuration when the collector starts.
func (cfg *Config) Validate() error {
	var errs []error
	if cfg.Header == "" {
		errs = append(errs, errors.New("header must not be empty"))
	}
	if len(cfg.Keys) == 0 && cfg.KeysFile == "" {
		errs = append(errs, errors.New("configure keys, keys_file or both"))
	}
	if cfg.ReloadInterval < 0 {
		errs = append(errs, errors.New("reload_interval must not be negative"))
	}
	if _, err := newKeySet(cfg.Keys); err != nil {
		errs = append(errs, err)
	}
	return errors.Join(errs...)
}

func (k KeyConfig) validate() error {
	if k.Name == "" {
		return errors.New("key without a name")
	}
	if !isSHA256Hex(k.SHA256) {
		return fmt.Errorf("key %q: sha256 must be 64 lowercase hex characters", k.Name)
	}
	return nil
}
