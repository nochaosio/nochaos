package privacy

import (
	"regexp"
	"strings"
)

type builtin struct {
	re    *regexp.Regexp
	check func(string) bool
	// pre is a cheap test on the whole string; when false the regexp is skipped.
	// run is the longest digit sequence, where . - / ( ) space and + do not break it.
	pre func(s string, run int) bool
}

func hasByte(b byte) func(string, int) bool {
	return func(s string, _ int) bool { return strings.IndexByte(s, b) >= 0 }
}

func minDigits(n int) func(string, int) bool {
	return func(_ string, d int) bool { return d >= n }
}

var builtins = map[Detector]builtin{
	Email: {re: regexp.MustCompile(`(?i)[a-z0-9._%+\-]{1,64}@[a-z0-9\-]{1,63}(?:\.[a-z0-9\-]{1,63})*\.[a-z]{2,24}`), pre: hasByte('@')},
	// Formatted or bare 11 digits, validated by the check digits.
	CPF:  {re: regexp.MustCompile(`\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b`), check: validCPF, pre: minDigits(11)},
	CNPJ: {re: regexp.MustCompile(`\b\d{2}\.?\d{3}\.?\d{3}/?\d{4}-?\d{2}\b`), check: validCNPJ, pre: minDigits(14)},
	// 13 to 19 digits, optionally grouped by spaces or dashes, validated by Luhn.
	CreditCard: {re: regexp.MustCompile(`\b(?:\d[ \-]?){12,18}\d\b`), check: luhn, pre: minDigits(13)},
	// Brazilian numbers with area code, or any number in E.164 form.
	Phone:  {re: regexp.MustCompile(`(?:\+\d{1,3}[ \-]?)?\(\d{2}\)[ \-]?9?\d{4}[ \-]?\d{4}\b|\+\d{8,15}\b`), pre: func(s string, d int) bool { return d >= 8 && strings.ContainsAny(s, "(+") }},
	IPv4:   {re: regexp.MustCompile(`\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b`), pre: func(s string, d int) bool { return d >= 4 && strings.Count(s, ".") >= 3 }},
	Bearer: {re: regexp.MustCompile(`(?i)\bbearer\s+[A-Za-z0-9\-._~+/]{8,}=*`), pre: func(s string, _ int) bool { return strings.Contains(s, "earer") || strings.Contains(s, "EARER") }},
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

func validCPF(s string) bool {
	d := digits(s)
	if len(d) != 11 || allSame(d) {
		return false
	}
	for _, n := range []int{9, 10} {
		sum := 0
		for i := 0; i < n; i++ {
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
	for i, w := range [][]int{w1, w2} {
		sum := 0
		for j, x := range w {
			sum += d[j] * x
		}
		r := sum % 11
		dv := 0
		if r >= 2 {
			dv = 11 - r
		}
		if dv != d[12+i] {
			return false
		}
	}
	return true
}

func luhn(s string) bool {
	d := digits(s)
	if len(d) < 13 || len(d) > 19 || allSame(d) || strings.Count(s, " ")+strings.Count(s, "-") > 4 {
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
