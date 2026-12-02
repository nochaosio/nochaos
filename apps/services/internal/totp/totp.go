// Package totp implements time-based one-time passwords (RFC 6238 over the
// HOTP of RFC 4226: HMAC-SHA1, 30 s steps, 6 digits) and the recovery codes
// that replace a lost authenticator. Standard library only.
package totp

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1" //nolint:gosec // RFC 6238 default; every authenticator app speaks it
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base32"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"net/url"
	"strings"
	"time"
)

const (
	// Period is the length of a time step in seconds.
	Period = 30
	// Digits is the length of a code.
	Digits = 6
	// Skew is how many steps before and after the current one are accepted
	// (clock drift between the server and the phone).
	Skew = 1
	// SecretBytes is the size of a new secret (160 bits, RFC 4226 section 4).
	SecretBytes = 20
	// RecoveryCodes is how many recovery codes a user gets at once.
	RecoveryCodes = 10
	// recoveryBytes is the entropy of one recovery code (80 bits).
	recoveryBytes = 10
)

var b32 = base32.StdEncoding.WithPadding(base32.NoPadding)

// NewSecret returns a random secret, base32 without padding (what the
// otpauth:// URI and authenticator apps expect).
func NewSecret() (string, error) {
	b := make([]byte, SecretBytes)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return b32.EncodeToString(b), nil
}

// DecodeSecret reads a base32 secret, tolerating lower case, spaces and
// padding.
func DecodeSecret(s string) ([]byte, error) {
	s = strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(s), " ", ""))
	s = strings.TrimRight(s, "=")
	key, err := b32.DecodeString(s)
	if err != nil || len(key) == 0 {
		return nil, errors.New("invalid TOTP secret")
	}
	return key, nil
}

// Step is the time step of t.
func Step(t time.Time) int64 { return t.Unix() / Period }

// HOTP is the RFC 4226 value of key at counter, with digits digits.
func HOTP(key []byte, counter int64, digits int) string {
	var msg [8]byte
	binary.BigEndian.PutUint64(msg[:], uint64(counter)) //nolint:gosec // time steps are never negative
	mac := hmac.New(sha1.New, key)
	mac.Write(msg[:])
	sum := mac.Sum(nil)
	off := sum[len(sum)-1] & 0x0f
	bin := binary.BigEndian.Uint32(sum[off:off+4]) & 0x7fffffff
	mod := uint32(1)
	for range digits {
		mod *= 10
	}
	out := []byte(itoa(bin % mod))
	for len(out) < digits {
		out = append([]byte{'0'}, out...)
	}
	return string(out)
}

func itoa(v uint32) string {
	if v == 0 {
		return "0"
	}
	var b [10]byte
	i := len(b)
	for v > 0 {
		i--
		b[i] = byte('0' + v%10)
		v /= 10
	}
	return string(b[i:])
}

// Code is the 6-digit code of key at step.
func Code(key []byte, step int64) string { return HOTP(key, step, Digits) }

// NormalizeCode strips the spaces and dashes people type in a code.
func NormalizeCode(code string) string {
	return strings.NewReplacer(" ", "", "-", "", "\t", "").Replace(strings.TrimSpace(code))
}

// Verify checks code against the steps around now and returns the step it
// matched. A step at or before lastStep is refused even when the code is
// right: each step is accepted once (RFC 6238 section 5.2). The caller must
// then record the step atomically (only if still above the stored one).
func Verify(key []byte, code string, now time.Time, lastStep int64) (int64, bool) {
	code = NormalizeCode(code)
	if len(code) != Digits {
		return 0, false
	}
	for _, c := range code {
		if c < '0' || c > '9' {
			return 0, false
		}
	}
	cur := Step(now)
	var matched int64
	ok := false
	// Every candidate is computed and compared in constant time, so the
	// response time says nothing about which step matched.
	for s := cur - Skew; s <= cur+Skew; s++ {
		if subtle.ConstantTimeCompare([]byte(Code(key, s)), []byte(code)) == 1 && s > lastStep && !ok {
			matched, ok = s, true
		}
	}
	return matched, ok
}

// URI is the otpauth:// URI an authenticator app reads from the QR code
// (Key Uri Format of Google Authenticator, understood by all of them).
func URI(issuer, account, secret string) string {
	label := url.PathEscape(issuer) + ":" + url.PathEscape(account)
	q := url.Values{}
	q.Set("secret", secret)
	q.Set("issuer", issuer)
	q.Set("algorithm", "SHA1")
	q.Set("digits", "6")
	q.Set("period", "30")
	return "otpauth://totp/" + label + "?" + q.Encode()
}

// NewRecoveryCodes returns n random codes shaped xxxx-xxxx-xxxx-xxxx
// (80 bits each, lower-case base32).
func NewRecoveryCodes(n int) ([]string, error) {
	out := make([]string, 0, n)
	for range n {
		b := make([]byte, recoveryBytes)
		if _, err := rand.Read(b); err != nil {
			return nil, err
		}
		s := strings.ToLower(b32.EncodeToString(b)) // 16 characters
		out = append(out, s[0:4]+"-"+s[4:8]+"-"+s[8:12]+"-"+s[12:16])
	}
	return out, nil
}

// NormalizeRecoveryCode lowers the case and removes separators, so
// "ABCD EFGH-..." and "abcd-efgh-..." are the same code.
func NormalizeRecoveryCode(code string) string {
	return strings.ToLower(NormalizeCode(code))
}

// HashRecoveryCode is what is stored of a recovery code: the SHA-256 of the
// user id and the normalized code (the user id keeps equal codes of two
// users apart; 80 random bits make a fast hash enough).
func HashRecoveryCode(userID, code string) string {
	sum := sha256.Sum256([]byte(userID + ":" + NormalizeRecoveryCode(code)))
	return hex.EncodeToString(sum[:])
}
