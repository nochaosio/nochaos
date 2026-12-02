package main

import (
	"bytes"
	"encoding/json"
	"os"
	"strings"
	"testing"
)

// Every module the CLI accepts must have a flag rule that reads the opt-in
// list, and every rule that reads it must be accepted by the CLI.
func TestOptInModulesMatchFlags(t *testing.T) {
	raw, err := os.ReadFile("../../../../infra/flags/modules.flagd.json")
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Flags map[string]struct {
			Targeting json.RawMessage `json:"targeting"`
		} `json:"flags"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	readsOptIn := map[string]bool{}
	for key, f := range doc.Flags {
		name, ok := strings.CutPrefix(key, "module.")
		if !ok {
			continue
		}
		var compact bytes.Buffer
		if err := json.Compact(&compact, f.Targeting); err != nil && len(f.Targeting) > 0 {
			t.Fatalf("module.%s: %v", name, err)
		}
		if strings.Contains(compact.String(), `{"var":"optin"}`) {
			readsOptIn[name] = true
		}
	}
	for m := range optInModules {
		if !readsOptIn[m] {
			t.Errorf("admin accepts %q but module.%s ignores the opt-in list", m, m)
		}
	}
	for m := range readsOptIn {
		if !optInModules[m] {
			t.Errorf("module.%s reads the opt-in list but admin module-optin refuses %q", m, m)
		}
	}
}
