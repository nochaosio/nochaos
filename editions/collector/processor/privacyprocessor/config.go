// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package privacyprocessor // import "github.com/nochaosio/nochaos/editions/collector/processor/privacyprocessor"

import (
	"errors"
	"fmt"
	"regexp"

	"go.opentelemetry.io/collector/component"
	"go.opentelemetry.io/collector/config/configopaque"

	"github.com/nochaosio/nochaos/editions/collector/processor/privacyprocessor/internal/redact"
)

const maxPatternLength = 300

var ruleName = regexp.MustCompile(`^[a-z][a-z0-9_]{1,39}$`)

// Config defines how the processor protects sensitive data.
type Config struct {
	// Rules are applied in order to every string attribute value, log body
	// and span status message.
	Rules []RuleConfig `mapstructure:"rules"`
	// DropAttributes are attribute keys removed wherever they appear.
	DropAttributes []string `mapstructure:"drop_attributes"`
	// HashKey keys the hash action. Required when any rule hashes.
	HashKey configopaque.String `mapstructure:"hash_key"`
}

// RuleConfig is one detector and the action applied to what it finds.
type RuleConfig struct {
	Name     string          `mapstructure:"name"`
	Detector redact.Detector `mapstructure:"detector"`
	// Pattern is an RE2 expression, used only by the custom detector.
	Pattern string        `mapstructure:"pattern"`
	Action  redact.Action `mapstructure:"action"`
}

var _ component.Config = (*Config)(nil)

// Validate checks the configuration when the collector starts.
func (cfg *Config) Validate() error {
	var errs []error
	seen := map[string]bool{}
	hashes := false
	for _, r := range cfg.Rules {
		if err := r.validate(); err != nil {
			errs = append(errs, err)
		}
		if seen[r.Name] {
			errs = append(errs, fmt.Errorf("rule %q: duplicate name", r.Name))
		}
		seen[r.Name] = true
		hashes = hashes || r.Action == redact.Hash
	}
	if hashes && cfg.HashKey == "" {
		errs = append(errs, errors.New("hash_key is required when a rule uses the hash action"))
	}
	for _, k := range cfg.DropAttributes {
		if k == "" {
			errs = append(errs, errors.New("drop_attributes: empty key"))
		}
	}
	return errors.Join(errs...)
}

func (r RuleConfig) validate() error {
	if !ruleName.MatchString(r.Name) {
		return fmt.Errorf("rule %q: name must be 2 to 40 lowercase letters, digits or _", r.Name)
	}
	if r.Action != redact.Mask && r.Action != redact.Hash {
		return fmt.Errorf("rule %q: action must be %q or %q", r.Name, redact.Mask, redact.Hash)
	}
	if !redact.Known(r.Detector) {
		return fmt.Errorf("rule %q: unknown detector %q", r.Name, r.Detector)
	}
	if r.Detector != redact.Custom {
		if r.Pattern != "" {
			return fmt.Errorf("rule %q: pattern is only valid with the custom detector", r.Name)
		}
		return nil
	}
	if r.Pattern == "" || len(r.Pattern) > maxPatternLength {
		return fmt.Errorf("rule %q: pattern must have 1 to %d characters", r.Name, maxPatternLength)
	}
	re, err := regexp.Compile(r.Pattern)
	if err != nil {
		return fmt.Errorf("rule %q: %w", r.Name, err)
	}
	if re.MatchString("") {
		return fmt.Errorf("rule %q: pattern must not match empty text", r.Name)
	}
	return nil
}

func (cfg *Config) redactRules() []redact.Rule {
	rules := make([]redact.Rule, len(cfg.Rules))
	for i, r := range cfg.Rules {
		rules[i] = redact.Rule{Name: r.Name, Detector: r.Detector, Pattern: r.Pattern, Action: r.Action}
	}
	return rules
}
