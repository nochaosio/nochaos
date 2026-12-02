package llm

import (
	"fmt"
	"sort"
	"time"
)

// Advice is one way to spend less, with what it would save over 30 days at
// the traffic of the window. Every number is an estimate and says so.
type Advice struct {
	Kind      string  `json:"kind"` // downgrade, cache
	Service   string  `json:"service"`
	Operation string  `json:"operation"`
	Model     string  `json:"model"`
	Suggested string  `json:"suggested,omitempty"`
	Calls     float64 `json:"calls"`
	AvgInput  float64 `json:"avg_input_tokens"`
	AvgOutput float64 `json:"avg_output_tokens"`
	// SavingsUSD30d projects the window's traffic over 30 days.
	SavingsUSD30d float64 `json:"savings_usd_30d"`
	Reason        string  `json:"reason"`
}

// The advisor only speaks about steady, repeated calls.
const (
	adviceMinCalls = 20
	// Short calls: a small model handles classification, routing, extraction
	// and short answers as well; long reasoning and generation stay put.
	shortOutput = 400
	shortInput  = 6000
	// Caching pays off for long prompts that repeat with little cache use.
	cacheMinInput = 3000
	cacheMaxRatio = 0.1
	// cacheableShare is the share of input assumed to be a stable prefix
	// (system prompt, tools, documents): conservative on purpose.
	cacheableShare = 0.5
	maxAdvice      = 8
)

func advise(cat Catalog, usage map[[3]string]*Group, window time.Duration) []Advice {
	out := []Advice{}
	if window <= 0 {
		return out
	}
	scale := float64(30*24*time.Hour) / float64(window)
	for k, g := range usage {
		if g.Calls < adviceMinCalls || g.CostUSD <= 0 {
			continue
		}
		p, ok := cat.Lookup(g.Key)
		if !ok {
			continue
		}
		avgIn, avgOut := g.Tokens.Input/g.Calls, g.Tokens.Output/g.Calls
		base := Advice{Service: k[0], Operation: k[1], Model: g.Key, Calls: g.Calls, AvgInput: avgIn, AvgOutput: avgOut}
		if p.Cheaper != "" && avgOut <= shortOutput && avgIn <= shortInput {
			if c, ok := cat.Lookup(p.Cheaper); ok {
				if save := (g.CostUSD - c.Cost(g.Tokens)) * scale; save > 0.5 {
					a := base
					a.Kind, a.Suggested, a.SavingsUSD30d = "downgrade", p.Cheaper, save
					a.Reason = fmt.Sprintf("Calls average %.0f output tokens and %.0f input tokens: short tasks a smaller model usually handles. Try %s on a sample and compare.", avgOut, avgIn, p.Cheaper)
					out = append(out, a)
				}
			}
		}
		ratio := 0.0
		if g.Tokens.Input > 0 {
			ratio = g.Tokens.CacheRead / g.Tokens.Input
		}
		if p.CacheRead != nil && *p.CacheRead < p.Input && avgIn >= cacheMinInput && ratio < cacheMaxRatio {
			fresh := g.Tokens.Input - g.Tokens.CacheRead - g.Tokens.CacheWrite
			if save := fresh * cacheableShare * (p.Input - *p.CacheRead) / 1e6 * scale; save > 0.5 {
				a := base
				a.Kind, a.SavingsUSD30d = "cache", save
				a.Reason = fmt.Sprintf("Prompts average %.0f input tokens and %.0f%% come from the prompt cache. If half of each prompt is a stable prefix (system prompt, tools, documents), caching it saves this much.", avgIn, ratio*100)
				out = append(out, a)
			}
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].SavingsUSD30d > out[j].SavingsUSD30d })
	if len(out) > maxAdvice {
		out = out[:maxAdvice]
	}
	return out
}
