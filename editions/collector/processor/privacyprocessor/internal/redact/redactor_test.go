// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package redact

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func newRedactor(t *testing.T, rules ...Rule) *Redactor {
	t.Helper()
	r, err := New(rules, []byte("test-key"))
	require.NoError(t, err)
	return r
}

func TestRedactBuiltins(t *testing.T) {
	tests := []struct {
		detector Detector
		in       string
		want     string
	}{
		{Email, "user alice@example.com logged in", "user [REDACTED:r] logged in"},
		{CreditCard, "card 4111 1111 1111 1111 charged", "card [REDACTED:r] charged"},
		{CreditCard, "order 4111111111111112", "order 4111111111111112"},
		{Phone, "call +5511987654321 now", "call [REDACTED:r] now"},
		{IPv4, "from 192.168.10.20", "from [REDACTED:r]"},
		{BearerToken, "Authorization: Bearer abcdefgh12345", "Authorization: [REDACTED:r]"},
		{CPF, "cpf 529.982.247-25", "cpf [REDACTED:r]"},
		{CPF, "id 111.111.111-11", "id 111.111.111-11"},
		{CNPJ, "cnpj 11.222.333/0001-81", "cnpj [REDACTED:r]"},
	}
	for _, tt := range tests {
		t.Run(string(tt.detector)+"/"+tt.in, func(t *testing.T) {
			r := newRedactor(t, Rule{Name: "r", Detector: tt.detector, Action: Mask})
			got, changed := r.Redact(tt.in)
			assert.Equal(t, tt.want, got)
			assert.Equal(t, tt.in != tt.want, changed)
		})
	}
}

func TestRedactHashIsStableAndKeyed(t *testing.T) {
	rule := Rule{Name: "email", Detector: Email, Action: Hash}
	a := newRedactor(t, rule)
	first, _ := a.Redact("alice@example.com")
	second, _ := a.Redact("alice@example.com")
	assert.Equal(t, first, second)
	assert.Regexp(t, `^hash:[0-9a-f]{16}$`, first)

	other, err := New([]Rule{rule}, []byte("another-key"))
	require.NoError(t, err)
	third, _ := other.Redact("alice@example.com")
	assert.NotEqual(t, first, third)
}

func TestRedactCustomPattern(t *testing.T) {
	r := newRedactor(t, Rule{Name: "customer", Detector: Custom, Pattern: `cust-[0-9]{6}`, Action: Mask})
	got, changed := r.Redact("customer cust-123456 paid")
	assert.True(t, changed)
	assert.Equal(t, "customer [REDACTED:customer] paid", got)
}

func TestRedactSkipsShortAndInvalidUTF8(t *testing.T) {
	r := newRedactor(t, Rule{Name: "email", Detector: Email, Action: Mask})
	for _, in := range []string{"a@b", "\xff\xfealice@example.com"} {
		got, changed := r.Redact(in)
		assert.False(t, changed)
		assert.Equal(t, in, got)
	}
}

func TestNewRejectsUnknownDetector(t *testing.T) {
	_, err := New([]Rule{{Name: "x", Detector: "nope", Action: Mask}}, nil)
	assert.ErrorContains(t, err, "unknown detector")
}

func BenchmarkRedactNoMatch(b *testing.B) {
	r, _ := New([]Rule{
		{Name: "email", Detector: Email, Action: Mask},
		{Name: "card", Detector: CreditCard, Action: Mask},
		{Name: "bearer", Detector: BearerToken, Action: Mask},
	}, nil)
	b.ReportAllocs()
	for b.Loop() {
		r.Redact("GET /api/v1/orders/42 returned 200 in 12ms")
	}
}
