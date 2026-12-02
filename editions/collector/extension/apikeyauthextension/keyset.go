// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package apikeyauthextension // import "github.com/nochaosio/nochaos/editions/collector/extension/apikeyauthextension"

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"

	"go.yaml.in/yaml/v3"
)

// keySet maps the SHA-256 of each accepted key to its configuration.
type keySet map[string]KeyConfig

func newKeySet(keys ...[]KeyConfig) (keySet, error) {
	set := keySet{}
	for _, list := range keys {
		for _, k := range list {
			if err := k.validate(); err != nil {
				return nil, err
			}
			if prev, dup := set[k.SHA256]; dup {
				return nil, fmt.Errorf("keys %q and %q have the same hash", prev.Name, k.Name)
			}
			set[k.SHA256] = k
		}
	}
	return set, nil
}

func (s keySet) lookup(key string) (KeyConfig, bool) {
	k, ok := s[hashKey(key)]
	return k, ok
}

func hashKey(key string) string {
	sum := sha256.Sum256([]byte(key))
	return hex.EncodeToString(sum[:])
}

func isSHA256Hex(s string) bool {
	if len(s) != sha256.Size*2 {
		return false
	}
	for _, c := range s {
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') {
			return false
		}
	}
	return true
}

type keysFile struct {
	Keys []KeyConfig `yaml:"keys"`
}

func readKeysFile(path string) ([]KeyConfig, error) {
	data, err := os.ReadFile(path) //nolint:gosec // the path comes from the collector configuration
	if err != nil {
		return nil, err
	}
	var f keysFile
	if err := yaml.Unmarshal(data, &f); err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	return f.Keys, nil
}
