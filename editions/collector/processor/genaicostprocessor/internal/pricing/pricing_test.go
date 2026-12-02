// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package pricing

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestNormalize(t *testing.T) {
	tests := map[string]string{
		"us.anthropic.claude-sonnet-4-20250514-v1:0": "claude-sonnet-4",
		"anthropic/claude-haiku-4-5@20251001":        "claude-haiku-4-5",
		"models/gemini-2.5-flash":                    "gemini-2.5-flash",
		"gpt-4o-2024-08-06":                          "gpt-4o",
		"GPT-5-Mini":                                 "gpt-5-mini",
	}
	for in, want := range tests {
		assert.Equal(t, want, Normalize(in), in)
	}
}

func TestLookupLongestPrefixAtBoundary(t *testing.T) {
	c := NewCatalog(nil, true)

	p, ok := c.Lookup("gpt-4o-mini-2024-07-18")
	assert.True(t, ok)
	assert.Equal(t, "gpt-4o-mini", p.Model)

	p, ok = c.Lookup("claude-opus-4-5-20251101")
	assert.True(t, ok)
	assert.Equal(t, "claude-opus-4-5", p.Model)

	_, ok = c.Lookup("gpt-4oops")
	assert.False(t, ok)

	_, ok = c.Lookup("")
	assert.False(t, ok)
}

func TestLookupOverridesWin(t *testing.T) {
	c := NewCatalog([]Price{{Model: "Claude", Input: 1, Output: 1}}, true)
	p, ok := c.Lookup("claude-opus-4-5")
	assert.True(t, ok)
	assert.Equal(t, "claude", p.Model)
}

func TestLookupWithoutBuiltin(t *testing.T) {
	c := NewCatalog([]Price{{Model: "llama-3-70b", Input: 0.5, Output: 0.5}}, false)
	_, ok := c.Lookup("gpt-4o")
	assert.False(t, ok)
	_, ok = c.Lookup("llama-3-70b-instruct")
	assert.True(t, ok)
}

func TestCostSplitsCachedTokens(t *testing.T) {
	p := Price{Input: 3, Output: 15, CacheRead: usd(0.3), CacheWrite: usd(3.75)}
	got := p.Cost(Usage{Input: 1_000_000, Output: 100_000, CacheRead: 400_000, CacheWrite: 100_000})
	want := (500_000*3.0 + 400_000*0.3 + 100_000*3.75 + 100_000*15.0) / 1e6
	assert.InDelta(t, want, got, 1e-9)
}

func TestCostCachedPricedAsInputWhenUnset(t *testing.T) {
	p := Price{Input: 2, Output: 8}
	assert.InDelta(t, 2.0, p.Cost(Usage{Input: 1_000_000, CacheRead: 500_000}), 1e-9)
}
