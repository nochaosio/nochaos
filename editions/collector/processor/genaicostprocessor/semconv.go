// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package genaicostprocessor // import "github.com/nochaosio/nochaos/editions/collector/processor/genaicostprocessor"

import (
	"go.opentelemetry.io/collector/pdata/pcommon"

	"github.com/nochaosio/nochaos/editions/collector/processor/genaicostprocessor/internal/pricing"
)

const (
	attrOperation     = "gen_ai.operation.name"
	attrRequestModel  = "gen_ai.request.model"
	attrResponseModel = "gen_ai.response.model"
)

// Token counts come under the current semantic conventions and under the
// names older SDKs and OpenLLMetry still send. The first present name wins.
var (
	inputTokenAttrs      = []string{"gen_ai.usage.input_tokens", "gen_ai.usage.prompt_tokens"}
	outputTokenAttrs     = []string{"gen_ai.usage.output_tokens", "gen_ai.usage.completion_tokens"}
	cacheReadTokenAttrs  = []string{"gen_ai.usage.cache_read.input_tokens", "gen_ai.usage.cache_read_input_tokens"}
	cacheWriteTokenAttrs = []string{"gen_ai.usage.cache_write.input_tokens", "gen_ai.usage.cache_creation.input_tokens", "gen_ai.usage.cache_creation_input_tokens"}
)

// Agent and tool spans wrap model calls; pricing them would count the same
// tokens twice.
var wrapperOperations = map[string]bool{
	"invoke_agent": true,
	"create_agent": true,
	"execute_tool": true,
}

type modelCall struct {
	model string
	usage pricing.Usage
}

func readModelCall(attrs pcommon.Map) (modelCall, bool) {
	if op, ok := attrs.Get(attrOperation); ok && wrapperOperations[op.Str()] {
		return modelCall{}, false
	}
	model := firstString(attrs, attrResponseModel, attrRequestModel)
	if model == "" {
		return modelCall{}, false
	}
	input, hasInput := firstNumber(attrs, inputTokenAttrs)
	output, hasOutput := firstNumber(attrs, outputTokenAttrs)
	if !hasInput && !hasOutput {
		return modelCall{}, false
	}
	cacheRead, _ := firstNumber(attrs, cacheReadTokenAttrs)
	cacheWrite, _ := firstNumber(attrs, cacheWriteTokenAttrs)
	return modelCall{
		model: model,
		usage: pricing.Usage{Input: input, Output: output, CacheRead: cacheRead, CacheWrite: cacheWrite},
	}, true
}

func firstString(attrs pcommon.Map, keys ...string) string {
	for _, k := range keys {
		if v, ok := attrs.Get(k); ok && v.Str() != "" {
			return v.Str()
		}
	}
	return ""
}

func firstNumber(attrs pcommon.Map, keys []string) (float64, bool) {
	for _, k := range keys {
		v, ok := attrs.Get(k)
		if !ok {
			continue
		}
		switch v.Type() {
		case pcommon.ValueTypeInt:
			return float64(v.Int()), true
		case pcommon.ValueTypeDouble:
			return v.Double(), true
		}
	}
	return 0, false
}
