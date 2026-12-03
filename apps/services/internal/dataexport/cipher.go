package dataexport

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strings"
)

// Cipher seals the secret keys of destinations with AES-256-GCM. The
// tenant is the additional data, so a ciphertext copied to another
// organization's row does not open.
type Cipher struct{ aead cipher.AEAD }

// ErrNoKey means neither DATA_EXPORT_KEY nor NOTIFY_KEY is set.
var ErrNoKey = errors.New("data export is not configured on this platform (DATA_EXPORT_KEY)")

// hkdfInfo separates the derived key from every other use of NOTIFY_KEY.
const hkdfInfo = "nochaos data-export secret key v1"

// NewCipher takes DATA_EXPORT_KEY (64 hex characters). When it is empty the
// key is derived from NOTIFY_KEY with HKDF-SHA256, so an installation that
// predates this feature needs no new secret. Both empty: a nil Cipher, on
// which every call fails with ErrNoKey.
func NewCipher(exportKeyHex, notifyKeyHex string) (*Cipher, error) {
	var key []byte
	switch {
	case strings.TrimSpace(exportKeyHex) != "":
		k, err := hex.DecodeString(strings.TrimSpace(exportKeyHex))
		if err != nil || len(k) != 32 {
			return nil, errors.New("DATA_EXPORT_KEY must be 64 hex characters (32 bytes)")
		}
		key = k
	case strings.TrimSpace(notifyKeyHex) != "":
		ikm, err := hex.DecodeString(strings.TrimSpace(notifyKeyHex))
		if err != nil || len(ikm) != 32 {
			return nil, errors.New("NOTIFY_KEY must be 64 hex characters (32 bytes)")
		}
		k, err := hkdf.Key(sha256.New, ikm, nil, hkdfInfo, 32)
		if err != nil {
			return nil, err
		}
		key = k
	default:
		return nil, nil
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &Cipher{aead: aead}, nil
}

func aad(tenant string) []byte { return []byte("data-export\x00" + tenant) }

// Seal encrypts a secret key for one tenant.
func (c *Cipher) Seal(tenant, plain string) ([]byte, error) {
	if c == nil {
		return nil, ErrNoKey
	}
	nonce := make([]byte, c.aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	return c.aead.Seal(nonce, nonce, []byte(plain), aad(tenant)), nil
}

// Open decrypts what Seal returned for the same tenant.
func (c *Cipher) Open(tenant string, sealed []byte) (string, error) {
	if c == nil {
		return "", ErrNoKey
	}
	n := c.aead.NonceSize()
	if len(sealed) < n {
		return "", errors.New("sealed secret too short")
	}
	plain, err := c.aead.Open(nil, sealed[:n], sealed[n:], aad(tenant))
	if err != nil {
		return "", errors.New("cannot decrypt the secret key (DATA_EXPORT_KEY or NOTIFY_KEY changed?)")
	}
	return string(plain), nil
}
