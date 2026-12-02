// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package pricing

// BuiltinAsOf is when the built-in list prices were last checked.
const BuiltinAsOf = "2026-11-08"

func usd(v float64) *float64 { return &v }

// Builtin holds public list prices per million tokens. Negotiated, batch or
// self-hosted prices belong in the processor's prices setting.
var Builtin = []Price{
	{Model: "claude-opus-4", Provider: "anthropic", Input: 15, Output: 75, CacheRead: usd(1.5), CacheWrite: usd(18.75)},
	{Model: "claude-opus-4-5", Provider: "anthropic", Input: 5, Output: 25, CacheRead: usd(0.5), CacheWrite: usd(6.25)},
	{Model: "claude-opus-5", Provider: "anthropic", Input: 5, Output: 25, CacheRead: usd(0.5), CacheWrite: usd(6.25)},
	{Model: "claude-opus-5-5", Provider: "anthropic", Input: 4, Output: 20, CacheRead: usd(0.4), CacheWrite: usd(5)},
	{Model: "claude-sonnet-4", Provider: "anthropic", Input: 3, Output: 15, CacheRead: usd(0.3), CacheWrite: usd(3.75)},
	{Model: "claude-sonnet-5", Provider: "anthropic", Input: 2, Output: 10, CacheRead: usd(0.2), CacheWrite: usd(2.5)},
	{Model: "claude-sonnet-5-5", Provider: "anthropic", Input: 2, Output: 10, CacheRead: usd(0.2), CacheWrite: usd(2.5)},
	{Model: "claude-haiku-4-5", Provider: "anthropic", Input: 1, Output: 5, CacheRead: usd(0.1), CacheWrite: usd(1.25)},
	{Model: "claude-haiku-5-5", Provider: "anthropic", Input: 0.1, Output: 0.5, CacheRead: usd(0.01), CacheWrite: usd(0.125)},
	{Model: "claude-3-5-haiku", Provider: "anthropic", Input: 0.8, Output: 4, CacheRead: usd(0.08), CacheWrite: usd(1)},
	{Model: "claude-3-7-sonnet", Provider: "anthropic", Input: 3, Output: 15, CacheRead: usd(0.3), CacheWrite: usd(3.75)},

	{Model: "gpt-5", Provider: "openai", Input: 1.25, Output: 10, CacheRead: usd(0.125)},
	{Model: "gpt-5-mini", Provider: "openai", Input: 0.25, Output: 2, CacheRead: usd(0.025)},
	{Model: "gpt-5-nano", Provider: "openai", Input: 0.05, Output: 0.4, CacheRead: usd(0.005)},
	{Model: "gpt-4.1", Provider: "openai", Input: 2, Output: 8, CacheRead: usd(0.5)},
	{Model: "gpt-4.1-mini", Provider: "openai", Input: 0.4, Output: 1.6, CacheRead: usd(0.1)},
	{Model: "gpt-4.1-nano", Provider: "openai", Input: 0.1, Output: 0.4, CacheRead: usd(0.025)},
	{Model: "gpt-4o", Provider: "openai", Input: 2.5, Output: 10, CacheRead: usd(1.25)},
	{Model: "gpt-4o-mini", Provider: "openai", Input: 0.15, Output: 0.6, CacheRead: usd(0.075)},
	{Model: "o3", Provider: "openai", Input: 2, Output: 8, CacheRead: usd(0.5)},
	{Model: "o4-mini", Provider: "openai", Input: 1.1, Output: 4.4, CacheRead: usd(0.275)},
	{Model: "text-embedding-3-small", Provider: "openai", Input: 0.02},
	{Model: "text-embedding-3-large", Provider: "openai", Input: 0.13},

	{Model: "gemini-2.5-pro", Provider: "gcp.gemini", Input: 1.25, Output: 10, CacheRead: usd(0.31)},
	{Model: "gemini-2.5-flash", Provider: "gcp.gemini", Input: 0.3, Output: 2.5, CacheRead: usd(0.075)},
	{Model: "gemini-2.5-flash-lite", Provider: "gcp.gemini", Input: 0.1, Output: 0.4, CacheRead: usd(0.025)},
	{Model: "gemini-2.0-flash", Provider: "gcp.gemini", Input: 0.1, Output: 0.4, CacheRead: usd(0.025)},

	{Model: "mistral-large", Provider: "mistral_ai", Input: 2, Output: 6},
	{Model: "mistral-small", Provider: "mistral_ai", Input: 0.1, Output: 0.3},
}
