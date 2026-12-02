// Package password hashes passwords with argon2id in PHC string format.
package password

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"

	"golang.org/x/crypto/argon2"
)

// OWASP argon2id baseline (19 MiB, t=2, p=1): with the semaphore below a
// burst of logins cannot exhaust the API's memory.
const (
	memory  = 19 * 1024
	time    = 2
	threads = 1
	keyLen  = 32
	MinLen  = 10
	MaxLen  = 256
	// maxMemory bounds what a stored hash may ask for.
	maxMemory = 256 * 1024
)

var (
	ErrTooShort = fmt.Errorf("password must be at least %d characters", MinLen)
	ErrTooLong  = fmt.Errorf("password must be at most %d characters", MaxLen)
	// slots caps concurrent hashing per process.
	slots = make(chan struct{}, 2)
)

func acquire() func() { slots <- struct{}{}; return func() { <-slots } }

// dummy is verified when a login does not exist, so response time does not
// reveal which logins are registered.
var dummy, _ = Hash("timing-equalizer-not-a-password")

// VerifyNothing spends the same time as a real Verify.
func VerifyNothing(pw string) { _, _ = Verify(pw, dummy) }

// Hash returns the password in the PHC argon2id format, salt and parameters
// included, so Verify needs nothing else.
func Hash(pw string) (string, error) {
	if len(pw) < MinLen {
		return "", ErrTooShort
	}
	return hash(pw)
}

// HashDefault hashes a well-known default password (the default admin's
// "admin") without the length rule: such a password is only ever accepted
// together with a forced change at first sign-in.
func HashDefault(pw string) (string, error) { return hash(pw) }

func hash(pw string) (string, error) {
	if len(pw) > MaxLen {
		return "", ErrTooLong
	}
	defer acquire()()
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	key := argon2.IDKey([]byte(pw), salt, time, memory, threads, keyLen)
	b := base64.RawStdEncoding
	return fmt.Sprintf("$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s", argon2.Version, memory, time, threads, b.EncodeToString(salt), b.EncodeToString(key)), nil
}

func Verify(pw, encoded string) (bool, error) {
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 || parts[1] != "argon2id" {
		return false, errors.New("unknown hash format")
	}
	var m uint32
	var t uint32
	var p uint8
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &m, &t, &p); err != nil {
		return false, err
	}
	if m > maxMemory || t > 10 || p == 0 || p > 8 || len(pw) > MaxLen {
		return false, errors.New("hash parameters out of bounds")
	}
	b := base64.RawStdEncoding
	salt, err := b.DecodeString(parts[4])
	if err != nil {
		return false, err
	}
	want, err := b.DecodeString(parts[5])
	if err != nil {
		return false, err
	}
	release := acquire()
	got := argon2.IDKey([]byte(pw), salt, t, m, p, uint32(len(want)))
	release()
	return subtle.ConstantTimeCompare(got, want) == 1, nil
}
