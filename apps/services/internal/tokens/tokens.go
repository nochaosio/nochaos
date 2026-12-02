// Package tokens generates and checks ingestion tokens
// (docs/architecture.md#authentication-and-tenant-injection).
//
// Format: oop_<43 base62 chars> (32 random bytes). Only the hex SHA-256 is
// stored; the plaintext token is shown to the user exactly once.
package tokens

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"math/big"
	"strings"
)

const (
	Prefix    = "oop_"
	MCPPrefix = "mcp_" // read-only key of the MCP server (cmd/mcp), never accepted for ingestion
	// ConfigPrefix: a configuration-as-code key (CI applying YAML/JSON),
	// accepted only on /api/config/*, never for ingestion.
	ConfigPrefix = "cfg_"
	MaxActive    = 3 // per environment
	base62       = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
)

// Generate returns the plaintext token, the hash to persist and a short
// display label (oop_ + first 6 chars).
func Generate() (plain, hash, display string) { return generate(Prefix) }

// GenerateMCP is Generate for MCP keys (mcp_ prefix, same strength).
func GenerateMCP() (plain, hash, display string) { return generate(MCPPrefix) }

// GenerateConfig is Generate for configuration keys (cfg_ prefix, same strength).
func GenerateConfig() (plain, hash, display string) { return generate(ConfigPrefix) }

func generate(prefix string) (plain, hash, display string) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		panic(err)
	}
	n := new(big.Int).SetBytes(buf)
	var sb strings.Builder
	base := big.NewInt(62)
	mod := new(big.Int)
	for n.Sign() > 0 {
		n.DivMod(n, base, mod)
		sb.WriteByte(base62[mod.Int64()])
	}
	body := sb.String()
	for len(body) < 43 {
		body += "0"
	}
	plain = prefix + body
	return plain, Hash(plain), plain[:len(prefix)+6]
}

// Hash is the hex SHA-256 of the plaintext token.
func Hash(plain string) string {
	sum := sha256.Sum256([]byte(plain))
	return hex.EncodeToString(sum[:])
}

// FromAuthorization extracts the token from "Bearer oop_..." and checks its
// format. A URL-encoded space (%20), common in OTEL_EXPORTER_OTLP_HEADERS, is accepted.
func FromAuthorization(h string) (string, bool) { return fromAuthorization(h, Prefix) }

// MCPFromAuthorization is FromAuthorization for "Bearer mcp_...".
func MCPFromAuthorization(h string) (string, bool) { return fromAuthorization(h, MCPPrefix) }

// ConfigFromAuthorization is FromAuthorization for "Bearer cfg_...".
func ConfigFromAuthorization(h string) (string, bool) { return fromAuthorization(h, ConfigPrefix) }

func fromAuthorization(h, prefix string) (string, bool) {
	h = strings.TrimSpace(strings.ReplaceAll(h, "%20", " "))
	const bearer = "bearer "
	if len(h) < len(bearer) || !strings.EqualFold(h[:len(bearer)], bearer) {
		return "", false
	}
	t := strings.TrimSpace(h[len(bearer):])
	if !strings.HasPrefix(t, prefix) || len(t) != len(prefix)+43 {
		return "", false
	}
	for _, c := range t[len(prefix):] {
		if !strings.ContainsRune(base62, c) {
			return "", false
		}
	}
	return t, true
}
