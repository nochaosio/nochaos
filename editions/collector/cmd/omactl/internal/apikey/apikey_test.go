// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package apikey

import (
	"bytes"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestNewFormat(t *testing.T) {
	key, err := NewRandom()
	require.NoError(t, err)
	assert.Regexp(t, `^oma_[0-9A-Za-z]{43}$`, key)
}

func TestNewIsDeterministicForAReader(t *testing.T) {
	a, err := New(bytes.NewReader(bytes.Repeat([]byte{7}, 32)))
	require.NoError(t, err)
	b, err := New(bytes.NewReader(bytes.Repeat([]byte{7}, 32)))
	require.NoError(t, err)
	assert.Equal(t, a, b)
}

func TestNewPadsSmallNumbers(t *testing.T) {
	key, err := New(bytes.NewReader(make([]byte, 32)))
	require.NoError(t, err)
	assert.Equal(t, "oma_"+strings.Repeat("0", 43), key)
}

func TestNewFailsOnShortRandom(t *testing.T) {
	_, err := New(bytes.NewReader([]byte{1, 2}))
	assert.Error(t, err)
}

func TestEntry(t *testing.T) {
	got := Entry("checkout", "oma_test", map[string]string{"environment": "production", "team": "payments"})
	want := "  - name: checkout\n" +
		"    sha256: " + Hash("oma_test") + "\n" +
		"    attributes:\n" +
		"      environment: \"production\"\n" +
		"      team: \"payments\"\n"
	assert.Equal(t, want, got)
}
