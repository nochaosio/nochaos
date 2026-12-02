// Package ids generates short, safe identifiers usable in Kubernetes names.
package ids

import (
	"crypto/rand"
	"errors"
	"math/big"
	"strings"

	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789"

// ErrNoClass: an account of the account class was asked for in a process
// whose edition has none (signals.AccountClass).
var ErrNoClass = errors.New("this edition has no account class")

// TenantID returns 8 chars of [a-z0-9] starting with a letter, valid as a
// namespace suffix (t-<id>) and as a Kubernetes label value. It never starts
// with the prefix of the process's account class.
func TenantID() string {
	c := signals.Class()
	for {
		id := random(8)
		if !c.Has(id) {
			return id
		}
	}
}

// ClassTenantID returns an id of the process's account class: its prefix,
// then random characters up to 8.
func ClassTenantID() (string, error) {
	c := signals.Class()
	if c.Prefix == "" {
		return "", ErrNoClass
	}
	return c.Prefix + random(8)[len(c.Prefix):], nil
}

func random(n int) string {
	var b strings.Builder
	b.WriteByte(alphabet[randInt(26)])
	for i := 1; i < n; i++ {
		b.WriteByte(alphabet[randInt(len(alphabet))])
	}
	return b.String()
}

// ValidTenantID checks the format before the id is used in resource names
// or URLs (pkg/signals, shared with other editions).
func ValidTenantID(id string) bool { return signals.ValidTenantID(id) }

// Namespace is the tenant's Kubernetes namespace (pkg/signals).
func Namespace(tenantID string) string { return signals.Namespace(tenantID) }

func randInt(n int) int {
	v, err := rand.Int(rand.Reader, big.NewInt(int64(n)))
	if err != nil {
		panic(err)
	}
	return int(v.Int64())
}
