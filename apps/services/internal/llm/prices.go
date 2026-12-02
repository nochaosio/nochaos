package llm

import (
	"regexp"
	"sort"
	"strings"
)

// Price is what one million tokens of a model cost, in US dollars.
// CacheRead and CacheWrite nil mean "same as Input".
type Price struct {
	Model      string   `json:"model"` // the catalog key: a model id or a prefix of one
	Provider   string   `json:"provider"`
	Input      float64  `json:"input"`
	Output     float64  `json:"output"`
	CacheRead  *float64 `json:"cache_read,omitempty"`
	CacheWrite *float64 `json:"cache_write,omitempty"`
	// Cheaper is a model of the same provider the advisor proposes for short
	// calls. Only built-in entries set it.
	Cheaper string `json:"cheaper,omitempty"`
	// Custom marks the account's own entries (negotiated or self-hosted prices).
	Custom bool `json:"custom"`
	// ReplacesList: an account entry with the same key as a list price, which
	// Entries leaves out. Removing the entry brings the list price back.
	ReplacesList bool `json:"replaces_list,omitempty"`
}

func f(v float64) *float64 { return &v }

// PricesAsOf is when the built-in list prices were last checked.
const PricesAsOf = "2026-11-08"

// Builtin are public list prices for the models companies use most. They are
// a starting point: an account with negotiated, batch or self-hosted prices
// overrides any of them (or adds its own models) in Settings.
var Builtin = []Price{
	// Anthropic: cache reads at a tenth of input, writes (5 minutes) at 1.25x.
	{Model: "claude-fable-5-1", Provider: "anthropic", Input: 10, Output: 50, CacheRead: f(1), CacheWrite: f(12.5), Cheaper: "claude-opus-5-5"},
	{Model: "claude-fable-5", Provider: "anthropic", Input: 10, Output: 50, CacheRead: f(1), CacheWrite: f(12.5), Cheaper: "claude-opus-5-5"},
	{Model: "claude-opus-5-5", Provider: "anthropic", Input: 4, Output: 20, CacheRead: f(0.4), CacheWrite: f(5), Cheaper: "claude-sonnet-5-5"},
	{Model: "claude-opus-5", Provider: "anthropic", Input: 5, Output: 25, CacheRead: f(0.5), CacheWrite: f(6.25), Cheaper: "claude-sonnet-5-5"},
	{Model: "claude-opus-4-8", Provider: "anthropic", Input: 5, Output: 25, CacheRead: f(0.5), CacheWrite: f(6.25), Cheaper: "claude-sonnet-5-5"},
	{Model: "claude-opus-4-7", Provider: "anthropic", Input: 5, Output: 25, CacheRead: f(0.5), CacheWrite: f(6.25), Cheaper: "claude-sonnet-5-5"},
	{Model: "claude-opus-4-6", Provider: "anthropic", Input: 5, Output: 25, CacheRead: f(0.5), CacheWrite: f(6.25), Cheaper: "claude-sonnet-5-5"},
	{Model: "claude-opus-4-5", Provider: "anthropic", Input: 5, Output: 25, CacheRead: f(0.5), CacheWrite: f(6.25), Cheaper: "claude-sonnet-5-5"},
	{Model: "claude-opus-4", Provider: "anthropic", Input: 15, Output: 75, CacheRead: f(1.5), CacheWrite: f(18.75), Cheaper: "claude-sonnet-5-5"},
	{Model: "claude-sonnet-5-5", Provider: "anthropic", Input: 2, Output: 10, CacheRead: f(0.2), CacheWrite: f(2.5), Cheaper: "claude-haiku-5-5"},
	{Model: "claude-sonnet-5", Provider: "anthropic", Input: 2, Output: 10, CacheRead: f(0.2), CacheWrite: f(2.5), Cheaper: "claude-haiku-5-5"},
	{Model: "claude-sonnet-4", Provider: "anthropic", Input: 3, Output: 15, CacheRead: f(0.3), CacheWrite: f(3.75), Cheaper: "claude-haiku-5-5"},
	{Model: "claude-3-7-sonnet", Provider: "anthropic", Input: 3, Output: 15, CacheRead: f(0.3), CacheWrite: f(3.75), Cheaper: "claude-haiku-5-5"},
	{Model: "claude-haiku-5-5", Provider: "anthropic", Input: 0.1, Output: 0.5, CacheRead: f(0.01), CacheWrite: f(0.125)},
	{Model: "claude-haiku-4-5", Provider: "anthropic", Input: 1, Output: 5, CacheRead: f(0.1), CacheWrite: f(1.25), Cheaper: "claude-haiku-5-5"},
	{Model: "claude-3-5-haiku", Provider: "anthropic", Input: 0.8, Output: 4, CacheRead: f(0.08), CacheWrite: f(1), Cheaper: "claude-haiku-5-5"},
	// OpenAI: cached input is discounted, writes cost the same as input.
	{Model: "gpt-5", Provider: "openai", Input: 1.25, Output: 10, CacheRead: f(0.125), Cheaper: "gpt-5-mini"},
	{Model: "gpt-5-mini", Provider: "openai", Input: 0.25, Output: 2, CacheRead: f(0.025), Cheaper: "gpt-5-nano"},
	{Model: "gpt-5-nano", Provider: "openai", Input: 0.05, Output: 0.4, CacheRead: f(0.005)},
	{Model: "gpt-4.1", Provider: "openai", Input: 2, Output: 8, CacheRead: f(0.5), Cheaper: "gpt-4.1-mini"},
	{Model: "gpt-4.1-mini", Provider: "openai", Input: 0.4, Output: 1.6, CacheRead: f(0.1), Cheaper: "gpt-4.1-nano"},
	{Model: "gpt-4.1-nano", Provider: "openai", Input: 0.1, Output: 0.4, CacheRead: f(0.025)},
	{Model: "gpt-4o", Provider: "openai", Input: 2.5, Output: 10, CacheRead: f(1.25), Cheaper: "gpt-4o-mini"},
	{Model: "gpt-4o-mini", Provider: "openai", Input: 0.15, Output: 0.6, CacheRead: f(0.075)},
	{Model: "o3", Provider: "openai", Input: 2, Output: 8, CacheRead: f(0.5), Cheaper: "o4-mini"},
	{Model: "o4-mini", Provider: "openai", Input: 1.1, Output: 4.4, CacheRead: f(0.275)},
	{Model: "text-embedding-3-small", Provider: "openai", Input: 0.02, Output: 0},
	{Model: "text-embedding-3-large", Provider: "openai", Input: 0.13, Output: 0},
	// Google
	{Model: "gemini-2.5-pro", Provider: "gcp.gemini", Input: 1.25, Output: 10, CacheRead: f(0.31), Cheaper: "gemini-2.5-flash"},
	{Model: "gemini-2.5-flash", Provider: "gcp.gemini", Input: 0.3, Output: 2.5, CacheRead: f(0.075), Cheaper: "gemini-2.5-flash-lite"},
	{Model: "gemini-2.5-flash-lite", Provider: "gcp.gemini", Input: 0.1, Output: 0.4, CacheRead: f(0.025)},
	{Model: "gemini-2.0-flash", Provider: "gcp.gemini", Input: 0.1, Output: 0.4, CacheRead: f(0.025)},
	// Mistral
	{Model: "mistral-large", Provider: "mistral_ai", Input: 2, Output: 6, Cheaper: "mistral-small"},
	{Model: "mistral-small", Provider: "mistral_ai", Input: 0.1, Output: 0.3},
}

// Catalog prices models: the account's own entries first, then the built-in
// list. Lookups match a model id against entries by longest prefix at a
// version boundary, so "claude-sonnet-5-5-20261001" is priced as
// "claude-sonnet-5-5" and "gpt-4o-mini" never as "gpt-4o".
type Catalog struct {
	custom  []Price
	builtin []Price
}

// NewCatalog combines the account's prices with the built-in ones.
func NewCatalog(custom []Price) Catalog {
	c := Catalog{custom: append([]Price{}, custom...), builtin: Builtin}
	for i := range c.custom {
		c.custom[i].Custom = true
	}
	return c
}

// Entries lists the catalog for the settings screen: the account's entries,
// then the built-in ones they do not replace.
func (c Catalog) Entries() []Price {
	listed := map[string]bool{}
	for _, p := range c.builtin {
		listed[p.Model] = true
	}
	seen := map[string]bool{}
	out := []Price{}
	for _, p := range c.custom {
		seen[p.Model] = true
		p.ReplacesList = listed[p.Model]
		out = append(out, p)
	}
	for _, p := range c.builtin {
		if !seen[p.Model] {
			out = append(out, p)
		}
	}
	return out
}

// vendorPrefix drops what clouds put in front of a model id:
// "us.anthropic.claude-...", "anthropic/claude-...", "models/gemini-...".
var vendorPrefix = regexp.MustCompile(`^(?:[a-z]{2}\.)?(?:global\.)?(?:anthropic|openai|google|meta|mistral|amazon|cohere|azure|models)[./]`)

// versionSuffix drops snapshot and deployment suffixes: "-20250514",
// "@20251101", "-v1:0", "-2024-08-06".
var versionSuffix = regexp.MustCompile(`(?:[-@]\d{8}|-\d{4}-\d{2}-\d{2}|-v\d+(?::\d+)?|:\d+)$`)

// Normalize turns a model id as instrumentations report it into a catalog key.
func Normalize(model string) string {
	m := strings.ToLower(strings.TrimSpace(model))
	for {
		n := vendorPrefix.ReplaceAllString(m, "")
		if n == m {
			break
		}
		m = n
	}
	for {
		n := versionSuffix.ReplaceAllString(m, "")
		if n == m {
			break
		}
		m = n
	}
	return m
}

func boundary(model, key string) bool {
	if !strings.HasPrefix(model, key) {
		return false
	}
	if len(model) == len(key) {
		return true
	}
	switch model[len(key)] {
	case '-', '@', ':', '.', '_', '/':
		return true
	}
	return false
}

func lookup(list []Price, model string) (Price, bool) {
	best, found := Price{}, false
	for _, p := range list {
		key := strings.ToLower(p.Model)
		if boundary(model, key) && (!found || len(key) > len(best.Model)) {
			best, found = p, true
		}
	}
	return best, found
}

// Lookup finds the price of a model id; ok is false for an unpriced model.
// The account's entries win over the built-in ones, also when they are less
// specific: a custom "claude" entry prices every Claude model.
func (c Catalog) Lookup(model string) (Price, bool) {
	if model == "" {
		return Price{}, false
	}
	raw := strings.ToLower(model)
	norm := Normalize(model)
	for _, m := range []string{raw, norm} {
		if p, ok := lookup(c.custom, m); ok {
			return p, true
		}
	}
	return lookup(c.builtin, norm)
}

// Tokens is a token count split the way prices are.
type Tokens struct {
	Input      float64 `json:"input"` // includes cache reads and writes (GenAI conventions)
	Output     float64 `json:"output"`
	CacheRead  float64 `json:"cache_read"`
	CacheWrite float64 `json:"cache_write"`
}

func (t Tokens) Total() float64 { return t.Input + t.Output }

func (t *Tokens) Add(o Tokens) {
	t.Input += o.Input
	t.Output += o.Output
	t.CacheRead += o.CacheRead
	t.CacheWrite += o.CacheWrite
}

// Cost prices tokens in US dollars. Input counts include the cached tokens
// (gen_ai.usage.input_tokens does), so those are taken out and priced at the
// cache rates.
func (p Price) Cost(t Tokens) float64 {
	fresh := t.Input - t.CacheRead - t.CacheWrite
	if fresh < 0 {
		fresh = 0
	}
	read, write := p.Input, p.Input
	if p.CacheRead != nil {
		read = *p.CacheRead
	}
	if p.CacheWrite != nil {
		write = *p.CacheWrite
	}
	return (fresh*p.Input + t.CacheRead*read + t.CacheWrite*write + t.Output*p.Output) / 1e6
}

// SortPrices orders entries by provider, then model.
func SortPrices(ps []Price) {
	sort.SliceStable(ps, func(i, j int) bool {
		if ps[i].Provider != ps[j].Provider {
			return ps[i].Provider < ps[j].Provider
		}
		return ps[i].Model < ps[j].Model
	})
}
