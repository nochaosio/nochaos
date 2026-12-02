package totp

import (
	"strings"
	"testing"
	"time"
)

// RFC 6238 appendix B, SHA1 rows: the seed is the ASCII "12345678901234567890"
// and the expected values have 8 digits.
func TestRFC6238Vectors(t *testing.T) {
	key := []byte("12345678901234567890")
	for _, v := range []struct {
		unix int64
		want string
	}{
		{59, "94287082"},
		{1111111109, "07081804"},
		{1111111111, "14050471"},
		{1234567890, "89005924"},
		{2000000000, "69279037"},
		{20000000000, "65353130"},
	} {
		got := HOTP(key, Step(time.Unix(v.unix, 0)), 8)
		if got != v.want {
			t.Errorf("t=%d: got %s, want %s", v.unix, got, v.want)
		}
		// The 6-digit code is the last 6 digits of the same truncation.
		if c := Code(key, Step(time.Unix(v.unix, 0))); c != v.want[2:] {
			t.Errorf("t=%d: 6 digits got %s, want %s", v.unix, c, v.want[2:])
		}
	}
}

// RFC 4226 appendix D (HOTP, 6 digits) for counters 0..9.
func TestRFC4226Vectors(t *testing.T) {
	key := []byte("12345678901234567890")
	want := []string{"755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"}
	for i, w := range want {
		if got := HOTP(key, int64(i), 6); got != w {
			t.Errorf("counter %d: got %s, want %s", i, got, w)
		}
	}
}

func TestSecretRoundTrip(t *testing.T) {
	s, err := NewSecret()
	if err != nil {
		t.Fatal(err)
	}
	if len(s) != 32 || strings.Contains(s, "=") {
		t.Fatalf("secret %q: want 32 base32 chars without padding", s)
	}
	k, err := DecodeSecret(strings.ToLower(s[:4]) + " " + s[4:])
	if err != nil || len(k) != SecretBytes {
		t.Fatalf("decode: %v %d", err, len(k))
	}
	if _, err := DecodeSecret("not base32!"); err == nil {
		t.Fatal("bad secret accepted")
	}
	if _, err := DecodeSecret(""); err == nil {
		t.Fatal("empty secret accepted")
	}
}

func TestVerifyWindowAndReplay(t *testing.T) {
	key := []byte("12345678901234567890")
	now := time.Unix(1_700_000_000, 0)
	cur := Step(now)
	for _, d := range []int64{-1, 0, 1} {
		code := Code(key, cur+d)
		step, ok := Verify(key, code, now, 0)
		if !ok || step != cur+d {
			t.Errorf("offset %d: ok=%v step=%d", d, ok, step)
		}
		// The same step again is a replay.
		if _, ok := Verify(key, code, now, step); ok {
			t.Errorf("offset %d: replay accepted", d)
		}
	}
	for _, d := range []int64{-3, -2, 2, 3} {
		if _, ok := Verify(key, Code(key, cur+d), now, 0); ok {
			t.Errorf("offset %d: accepted outside the window", d)
		}
	}
	// An older step than the last accepted one is refused as well.
	if _, ok := Verify(key, Code(key, cur-1), now, cur); ok {
		t.Error("code older than the last accepted step accepted")
	}
	// Spaces are tolerated, letters and wrong lengths are not.
	c := Code(key, cur)
	if _, ok := Verify(key, c[:3]+" "+c[3:], now, 0); !ok {
		t.Error("code with a space refused")
	}
	for _, bad := range []string{"", "12345", "1234567", "abcdef", c + "0"} {
		if _, ok := Verify(key, bad, now, 0); ok {
			t.Errorf("%q accepted", bad)
		}
	}
	// Another key does not match.
	other := []byte("another-key-another-")
	collides := false
	for d := int64(-1); d <= 1; d++ {
		collides = collides || Code(other, cur+d) == c
	}
	if _, ok := Verify(other, c, now, 0); ok && !collides {
		t.Error("code of another key accepted")
	}
}

func TestURI(t *testing.T) {
	u := URI("nochaos", "ana@example.com", "JBSWY3DPEHPK3PXP")
	for _, part := range []string{"otpauth://totp/nochaos:ana@example.com?", "secret=JBSWY3DPEHPK3PXP", "issuer=nochaos", "digits=6", "period=30", "algorithm=SHA1"} {
		if !strings.Contains(u, part) {
			t.Errorf("%s: missing %s", u, part)
		}
	}
	if u := URI("oma telemetry", "a b", "X"); !strings.HasPrefix(u, "otpauth://totp/oma%20telemetry:a%20b?") {
		t.Errorf("label not escaped: %s", u)
	}
}

func TestRecoveryCodes(t *testing.T) {
	codes, err := NewRecoveryCodes(RecoveryCodes)
	if err != nil || len(codes) != RecoveryCodes {
		t.Fatalf("%v %d", err, len(codes))
	}
	seen := map[string]bool{}
	for _, c := range codes {
		if len(c) != 19 || strings.Count(c, "-") != 3 || c != strings.ToLower(c) {
			t.Errorf("bad shape %q", c)
		}
		if seen[c] {
			t.Errorf("duplicate %q", c)
		}
		seen[c] = true
	}
	c := codes[0]
	h := HashRecoveryCode("user-1", c)
	if len(h) != 64 || strings.Contains(h, c) {
		t.Fatalf("hash %q", h)
	}
	if HashRecoveryCode("user-1", strings.ToUpper(strings.ReplaceAll(c, "-", " "))) != h {
		t.Error("normalization: upper case with spaces must hash the same")
	}
	if HashRecoveryCode("user-2", c) == h {
		t.Error("the user id must change the hash")
	}
}
