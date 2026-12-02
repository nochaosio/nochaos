// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package main

import (
	"bytes"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nochaosio/nochaos/editions/collector/cmd/omactl/internal/apikey"
)

func TestAPIKeyNew(t *testing.T) {
	var out bytes.Buffer
	require.NoError(t, run([]string{"apikey", "new", "--name", "checkout", "--attr", "environment=production"}, nil, &out))
	assert.Contains(t, out.String(), "name: checkout")
	assert.Contains(t, out.String(), "environment: \"production\"")
}

func TestAPIKeyNewRequiresName(t *testing.T) {
	assert.ErrorContains(t, run([]string{"apikey", "new"}, nil, &bytes.Buffer{}), "--name")
}

func TestAPIKeyHash(t *testing.T) {
	var out bytes.Buffer
	require.NoError(t, run([]string{"apikey", "hash"}, strings.NewReader("oma_test\n"), &out))
	assert.Equal(t, apikey.Hash("oma_test")+"\n", out.String())
}

func TestUnknownCommand(t *testing.T) {
	var out bytes.Buffer
	require.Error(t, run([]string{"nope"}, nil, &out))
	assert.Contains(t, out.String(), "Usage:")
}
