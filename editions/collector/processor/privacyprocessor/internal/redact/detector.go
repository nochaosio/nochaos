// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package redact

import (
	"regexp"
	"strings"
)

// Detector names a built-in kind of sensitive value.
type Detector string

// Built-in detectors, and Custom for a rule with its own pattern.
const (
	Email       Detector = "email"
	CreditCard  Detector = "credit_card"
	Phone       Detector = "phone"
	IPv4        Detector = "ipv4"
	BearerToken Detector = "bearer_token"
	CPF         Detector = "cpf"
	CNPJ        Detector = "cnpj"
	Custom      Detector = "custom"
)

type builtin struct {
	re *regexp.Regexp
	// valid rejects matches that only look like the value, such as order ids
	// that fail a check digit.
	valid func(string) bool
	// worth is a cheap test on the whole input that lets most strings skip
	// the regular expression. digitRun is the longest run of digits in it.
	worth func(s string, digitRun int) bool
}

var builtins = map[Detector]builtin{
	Email: {
		re:    regexp.MustCompile(`(?i)[a-z0-9._%+\-]{1,64}@[a-z0-9\-]{1,63}(?:\.[a-z0-9\-]{1,63})*\.[a-z]{2,24}`),
		worth: containsByte('@'),
	},
	CreditCard: {
		re:    regexp.MustCompile(`\b(?:\d[ \-]?){12,18}\d\b`),
		valid: luhn,
		worth: minDigits(13),
	},
	Phone: {
		re: regexp.MustCompile(`(?:\+\d{1,3}[ \-]?)?\(\d{2,3}\)[ \-]?9?\d{4}[ \-]?\d{4}\b|\+\d{8,15}\b`),
		worth: func(s string, d int) bool {
			return d >= 8 && strings.ContainsAny(s, "(+")
		},
	},
	IPv4: {
		re: regexp.MustCompile(`\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b`),
		worth: func(s string, d int) bool {
			return d >= 4 && strings.Count(s, ".") >= 3
		},
	},
	BearerToken: {
		re: regexp.MustCompile(`(?i)\bbearer\s+[A-Za-z0-9\-._~+/]{8,}=*`),
		worth: func(s string, _ int) bool {
			return strings.Contains(strings.ToLower(s), "bearer")
		},
	},
	CPF: {
		re:    regexp.MustCompile(`\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b`),
		valid: validCPF,
		worth: minDigits(11),
	},
	CNPJ: {
		re:    regexp.MustCompile(`\b\d{2}\.?\d{3}\.?\d{3}/?\d{4}-?\d{2}\b`),
		valid: validCNPJ,
		worth: minDigits(14),
	},
}

// Known reports whether d is a built-in detector or custom.
func Known(d Detector) bool {
	_, ok := builtins[d]
	return ok || d == Custom
}

func containsByte(b byte) func(string, int) bool {
	return func(s string, _ int) bool { return strings.IndexByte(s, b) >= 0 }
}

func minDigits(n int) func(string, int) bool {
	return func(_ string, d int) bool { return d >= n }
}

// longestDigitRun ignores the separators used in formatted documents, cards
// and phone numbers, so "4111 1111-1111" counts as 12 digits.
func longestDigitRun(s string) int {
	best, cur := 0, 0
	for i := 0; i < len(s); i++ {
		switch c := s[i]; {
		case c >= '0' && c <= '9':
			cur++
			best = max(best, cur)
		case strings.IndexByte(".-/ ()+", c) >= 0:
		default:
			cur = 0
		}
	}
	return best
}

func digits(s string) []int {
	out := make([]int, 0, len(s))
	for _, c := range s {
		if c >= '0' && c <= '9' {
			out = append(out, int(c-'0'))
		}
	}
	return out
}

func allSame(d []int) bool {
	for _, x := range d {
		if x != d[0] {
			return false
		}
	}
	return true
}

func luhn(s string) bool {
	d := digits(s)
	if len(d) < 13 || len(d) > 19 || allSame(d) {
		return false
	}
	sum := 0
	for i := len(d) - 1; i >= 0; i-- {
		x := d[i]
		if (len(d)-1-i)%2 == 1 {
			x *= 2
			if x > 9 {
				x -= 9
			}
		}
		sum += x
	}
	return sum%10 == 0
}

func validCPF(s string) bool {
	d := digits(s)
	if len(d) != 11 || allSame(d) {
		return false
	}
	for _, n := range []int{9, 10} {
		sum := 0
		for i := range n {
			sum += d[i] * (n + 1 - i)
		}
		r := sum * 10 % 11
		if r == 10 {
			r = 0
		}
		if r != d[n] {
			return false
		}
	}
	return true
}

func validCNPJ(s string) bool {
	d := digits(s)
	if len(d) != 14 || allSame(d) {
		return false
	}
	w1 := []int{5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2}
	w2 := append([]int{6}, w1...)
	for i, weights := range [][]int{w1, w2} {
		sum := 0
		for j, w := range weights {
			sum += d[j] * w
		}
		check := 0
		if r := sum % 11; r >= 2 {
			check = 11 - r
		}
		if check != d[12+i] {
			return false
		}
	}
	return true
}
