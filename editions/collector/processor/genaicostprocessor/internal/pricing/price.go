// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

// Package pricing turns GenAI token usage into a cost in US dollars.
package pricing

// Price is what one million tokens of a model cost, in US dollars.
type Price struct {
	Model    string
	Provider string
	Input    float64
	Output   float64
	// CacheRead and CacheWrite are nil when cached tokens cost the same as input.
	CacheRead  *float64
	CacheWrite *float64
}

// Usage is the token count of one call, split the way prices are.
// Input includes cached tokens, as gen_ai.usage.input_tokens does.
type Usage struct {
	Input      float64
	Output     float64
	CacheRead  float64
	CacheWrite float64
}

// Cost prices usage in US dollars.
func (p Price) Cost(u Usage) float64 {
	fresh := max(u.Input-u.CacheRead-u.CacheWrite, 0)
	read, write := p.Input, p.Input
	if p.CacheRead != nil {
		read = *p.CacheRead
	}
	if p.CacheWrite != nil {
		write = *p.CacheWrite
	}
	return (fresh*p.Input + u.CacheRead*read + u.CacheWrite*write + u.Output*p.Output) / 1e6
}
