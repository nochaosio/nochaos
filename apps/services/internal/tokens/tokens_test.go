package tokens

import (
	"strings"
	"testing"
)

func TestGenerateRoundTrip(t *testing.T) {
	seen := map[string]bool{}
	for i := 0; i < 200; i++ {
		plain, hash, display := Generate()
		if seen[plain] {
			t.Fatal("duplicate token")
		}
		seen[plain] = true
		got, ok := FromAuthorization("Bearer " + plain)
		if !ok || got != plain {
			t.Fatalf("FromAuthorization failed for %q", plain)
		}
		if Hash(plain) != hash || len(hash) != 64 {
			t.Fatal("inconsistent hash")
		}
		if display != plain[:10] {
			t.Fatalf("display = %q", display)
		}
	}
}

func TestFromAuthorization(t *testing.T) {
	plain, _, _ := Generate()
	cases := map[string]bool{
		"Bearer " + plain:            true,
		"bearer " + plain:            true,
		"Bearer%20" + plain:          true,
		"  Bearer   " + plain:        true,
		plain:                        false,
		"Basic " + plain:             false,
		"Bearer oop_short":           false,
		"Bearer xyz_" + plain[4:]:    false,
		"Bearer " + plain[:46] + "!": false,
		"":                           false,
	}
	for in, want := range cases {
		if _, ok := FromAuthorization(in); ok != want {
			t.Errorf("FromAuthorization(%q) = %v, want %v", in, ok, want)
		}
	}
}

func TestMCPTokens(t *testing.T) {
	plain, hash, display := GenerateMCP()
	if !strings.HasPrefix(plain, MCPPrefix) || len(plain) != len(MCPPrefix)+43 || display != plain[:10] || hash != Hash(plain) {
		t.Fatalf("bad mcp token %q %q", plain, display)
	}
	if got, ok := MCPFromAuthorization("Bearer " + plain); !ok || got != plain {
		t.Fatal("mcp token not parsed")
	}
	// The two kinds never stand in for each other.
	if _, ok := FromAuthorization("Bearer " + plain); ok {
		t.Fatal("an mcp token must not pass as an ingestion key")
	}
	ingest, _, _ := Generate()
	if _, ok := MCPFromAuthorization("Bearer " + ingest); ok {
		t.Fatal("an ingestion key must not pass as an mcp token")
	}
}
