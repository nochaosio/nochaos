// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package pricing_test

import (
	"fmt"

	"github.com/nochaosio/nochaos/editions/collector/processor/genaicostprocessor/internal/pricing"
)

func ExampleCatalog_Lookup() {
	c := pricing.NewCatalog(nil, true)
	p, _ := c.Lookup("us.anthropic.claude-sonnet-4-20250514-v1:0")
	fmt.Printf("%s costs $%.4f\n", p.Model, p.Cost(pricing.Usage{Input: 1200, Output: 300}))
	// Output: claude-sonnet-4 costs $0.0081
}
