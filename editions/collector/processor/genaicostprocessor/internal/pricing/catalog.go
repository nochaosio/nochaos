// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package pricing

import (
	"regexp"
	"strings"
)

// Catalog finds the price of a model id. Entries match by longest prefix at
// a version boundary, so "claude-sonnet-4-20250514" is priced as
// "claude-sonnet-4" and "gpt-4o-mini" is never priced as "gpt-4o".
// Overrides win over the built-in list, also when they are less specific.
type Catalog struct {
	overrides []Price
	builtin   []Price
}

// NewCatalog combines overrides with the built-in list, which is left out
// when withBuiltin is false.
func NewCatalog(overrides []Price, withBuiltin bool) Catalog {
	c := Catalog{overrides: lowerModels(overrides)}
	if withBuiltin {
		c.builtin = lowerModels(Builtin)
	}
	return c
}

func lowerModels(ps []Price) []Price {
	out := make([]Price, len(ps))
	for i, p := range ps {
		p.Model = strings.ToLower(p.Model)
		out[i] = p
	}
	return out
}

// Lookup returns the price of model and whether one was found.
func (c Catalog) Lookup(model string) (Price, bool) {
	if model == "" {
		return Price{}, false
	}
	raw := strings.ToLower(model)
	norm := Normalize(model)
	for _, m := range []string{raw, norm} {
		if p, ok := longestMatch(c.overrides, m); ok {
			return p, true
		}
	}
	return longestMatch(c.builtin, norm)
}

func longestMatch(prices []Price, model string) (Price, bool) {
	var best Price
	found := false
	for _, p := range prices {
		if atBoundary(model, p.Model) && (!found || len(p.Model) > len(best.Model)) {
			best, found = p, true
		}
	}
	return best, found
}

func atBoundary(model, key string) bool {
	if !strings.HasPrefix(model, key) {
		return false
	}
	if len(model) == len(key) {
		return true
	}
	return strings.IndexByte("-@:._/", model[len(key)]) >= 0
}

var (
	// vendorPrefix matches what clouds put before a model id:
	// "us.anthropic.claude-...", "anthropic/claude-...", "models/gemini-...".
	vendorPrefix = regexp.MustCompile(`^(?:[a-z]{2}\.)?(?:global\.)?(?:anthropic|openai|google|meta|mistral|amazon|cohere|azure|models)[./]`)
	// versionSuffix matches snapshot and deployment suffixes:
	// "-20250514", "@20251101", "-v1:0", "-2024-08-06".
	versionSuffix = regexp.MustCompile(`(?:[-@]\d{8}|-\d{4}-\d{2}-\d{2}|-v\d+(?::\d+)?|:\d+)$`)
)

// Normalize turns a model id as instrumentations report it into a catalog key.
func Normalize(model string) string {
	m := strings.ToLower(strings.TrimSpace(model))
	m = stripRepeatedly(vendorPrefix, m)
	return stripRepeatedly(versionSuffix, m)
}

func stripRepeatedly(re *regexp.Regexp, s string) string {
	for {
		next := re.ReplaceAllString(s, "")
		if next == s {
			return s
		}
		s = next
	}
}
