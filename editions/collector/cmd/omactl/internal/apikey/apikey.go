// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

// Package apikey creates ingestion API keys and the entries that accept them.
package apikey

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"math/big"
	"sort"
	"strings"
)

const (
	// Prefix lets secret scanners and humans recognise a key.
	Prefix     = "oma_"
	bodyLength = 43
	alphabet   = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
)

// New returns a key made of 32 random bytes in base62.
func New(random io.Reader) (string, error) {
	buf := make([]byte, 32)
	if _, err := io.ReadFull(random, buf); err != nil {
		return "", err
	}
	n := new(big.Int).SetBytes(buf)
	base := big.NewInt(int64(len(alphabet)))
	mod := new(big.Int)
	var body strings.Builder
	for n.Sign() > 0 {
		n.DivMod(n, base, mod)
		body.WriteByte(alphabet[mod.Int64()])
	}
	for body.Len() < bodyLength {
		body.WriteByte(alphabet[0])
	}
	return Prefix + body.String(), nil
}

// NewRandom is New with the operating system's random source.
func NewRandom() (string, error) { return New(rand.Reader) }

// Hash is the hex SHA-256 that the apikeyauth extension stores.
func Hash(key string) string {
	sum := sha256.Sum256([]byte(key))
	return hex.EncodeToString(sum[:])
}

// Entry renders the keys file entry that accepts key.
func Entry(name, key string, attributes map[string]string) string {
	var b strings.Builder
	fmt.Fprintf(&b, "  - name: %s\n    sha256: %s\n", name, Hash(key))
	if len(attributes) == 0 {
		return b.String()
	}
	names := make([]string, 0, len(attributes))
	for k := range attributes {
		names = append(names, k)
	}
	sort.Strings(names)
	b.WriteString("    attributes:\n")
	for _, k := range names {
		fmt.Fprintf(&b, "      %s: %q\n", k, attributes[k])
	}
	return b.String()
}
