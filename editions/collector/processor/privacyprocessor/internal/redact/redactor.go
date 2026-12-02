// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

// Package redact finds sensitive values in strings and replaces them.
package redact

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"regexp"
	"unicode/utf8"
)

// Action is what happens to a matched value.
type Action string

const (
	// Mask replaces the value with "[REDACTED:<rule>]".
	Mask Action = "mask"
	// Hash replaces the value with a keyed hash, so it can still be grouped
	// and counted without being readable.
	Hash Action = "hash"
)

// Rule is one detector and the action applied to what it finds.
type Rule struct {
	Name     string
	Detector Detector
	Pattern  string
	Action   Action
}

type compiledRule struct {
	name   string
	action Action
	re     *regexp.Regexp
	valid  func(string) bool
	worth  func(string, int) bool
}

// Redactor applies a set of rules. It is immutable and safe for concurrent use.
type Redactor struct {
	rules   []compiledRule
	hashKey []byte
}

// minLength skips strings too short to hold any supported value.
const minLength = 5

// New compiles rules. hashKey keys the Hash action.
func New(rules []Rule, hashKey []byte) (*Redactor, error) {
	r := &Redactor{hashKey: hashKey}
	for _, rule := range rules {
		c := compiledRule{name: rule.Name, action: rule.Action}
		if rule.Detector == Custom {
			re, err := regexp.Compile(rule.Pattern)
			if err != nil {
				return nil, fmt.Errorf("rule %q: %w", rule.Name, err)
			}
			c.re = re
		} else {
			b, ok := builtins[rule.Detector]
			if !ok {
				return nil, fmt.Errorf("rule %q: unknown detector %q", rule.Name, rule.Detector)
			}
			c.re, c.valid, c.worth = b.re, b.valid, b.worth
		}
		r.rules = append(r.rules, c)
	}
	return r, nil
}

// Empty reports whether the redactor has no rules.
func (r *Redactor) Empty() bool { return len(r.rules) == 0 }

// Redact returns s with every sensitive value replaced, and whether it changed.
func (r *Redactor) Redact(s string) (string, bool) {
	if len(s) < minLength || !utf8.ValidString(s) {
		return s, false
	}
	changed := false
	run := longestDigitRun(s)
	for _, rule := range r.rules {
		if rule.worth != nil && !rule.worth(s, run) {
			continue
		}
		s = rule.re.ReplaceAllStringFunc(s, func(v string) string {
			if rule.valid != nil && !rule.valid(v) {
				return v
			}
			changed = true
			if rule.action == Hash {
				return "hash:" + r.hash(v)
			}
			return "[REDACTED:" + rule.name + "]"
		})
	}
	return s, changed
}

func (r *Redactor) hash(v string) string {
	h := hmac.New(sha256.New, r.hashKey)
	h.Write([]byte(v))
	return hex.EncodeToString(h.Sum(nil))[:16]
}
