package password

import (
	"encoding/base64"
	"errors"
	"testing"

	"golang.org/x/crypto/argon2"
)

func TestHashVerify(t *testing.T) {
	h, err := Hash("correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	if ok, _ := Verify("correct horse battery", h); !ok {
		t.Fatal("correct password rejected")
	}
	if ok, _ := Verify("wrong horse battery", h); ok {
		t.Fatal("wrong password accepted")
	}
	if _, err := Hash("curta"); !errors.Is(err, ErrTooShort) {
		t.Fatal("short password accepted")
	}
	if _, err := Verify("x", "$bcrypt$abc"); err == nil {
		t.Fatal("invalid format accepted")
	}
}

func TestLimitsAndCompatibility(t *testing.T) {
	// Hashes made with the previous parameters (64 MiB, t=3, p=2) still verify.
	salt := []byte("saltsaltsaltsalt")
	key := argon2.IDKey([]byte("correct horse battery"), salt, 3, 64*1024, 2, 32)
	b := base64.RawStdEncoding
	old := "$argon2id$v=19$m=65536,t=3,p=2$" + b.EncodeToString(salt) + "$" + b.EncodeToString(key)
	if ok, err := Verify("correct horse battery", old); !ok || err != nil {
		t.Fatalf("old hash: %v %v", ok, err)
	}
	if _, err := Hash(string(make([]byte, MaxLen+1))); !errors.Is(err, ErrTooLong) {
		t.Fatal("overlong password accepted")
	}
	if _, err := Verify("whatever-password", "$argon2id$v=19$m=4194304,t=1,p=1$c2FsdA$a2V5"); err == nil {
		t.Fatal("a stored hash must not make us allocate 4 GiB")
	}
	VerifyNothing("anything") // must not panic
	if len(slots) != 0 {
		t.Fatal("hashing slots leaked")
	}
}
