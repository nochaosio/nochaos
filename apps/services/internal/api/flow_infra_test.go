package api

import (
	"bytes"
	"encoding/json"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// The flow module's lab (apps/flow, docs/flow.md) stays independent of the
// platform: the API reaches it only through FLOW_URL, the edge sends it
// /flow-lab/, and no platform code imports the lab's code.

// make dev's edge must send /flow-lab/ to the API, like /grafana/ and /jaeger/:
// without the route the portal's SPA answers every /flow-lab/ request with its
// index.html. The portal page itself lives at /flow (an SPA route), so the lab
// has its own path element.
func TestEdgeRoutesFlowToTheAPI(t *testing.T) {
	dev, err := os.ReadFile("../../../../dev/config/envoy.yaml")
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(dev, []byte("{match: {prefix: /flow-lab/}, route: {cluster: api")) {
		t.Error("dev/config/envoy.yaml does not send /flow-lab/ to the API (make dev)")
	}
	for _, bad := range []string{"{prefix: /flow}", "{prefix: /flow/}"} {
		if bytes.Contains(dev, []byte(bad)) {
			t.Errorf("dev/config/envoy.yaml routes %q to the API; that also takes the portal page /flow", bad)
		}
	}
}

// A quoted path into the lab's code: an import, a require or a file path.
var flowCodeRef = regexp.MustCompile(`['"` + "`" + `][^'"` + "`" + `\n]*apps/flow[^'"` + "`" + `\n]*['"` + "`" + `]`)

// Nothing in the platform code depends on the lab's code: only the proxy
// knows its URL, and the portal embeds it as a page. Comments may name it.
func TestPlatformDoesNotImportFlowLab(t *testing.T) {
	for _, root := range []string{"../..", "../../../portal/src"} {
		err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return err
			}
			switch filepath.Ext(path) {
			case ".go", ".js", ".jsx":
			default:
				return nil
			}
			if strings.HasSuffix(path, "flow_infra_test.go") {
				return nil
			}
			raw, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			if m := flowCodeRef.Find(raw); m != nil {
				t.Errorf("%s references the lab's code: %s", path, m)
			}
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
}

// The flag stays off by default: an operator turns the module on
// (infra/flags/modules.flagd.json, also read by make dev's flagd).
func TestFlowFlagIsOffByDefault(t *testing.T) {
	raw, err := os.ReadFile("../../../../infra/flags/modules.flagd.json")
	if err != nil {
		t.Fatal(err)
	}
	var file struct {
		Flags map[string]struct {
			DefaultVariant string `json:"defaultVariant"`
		} `json:"flags"`
	}
	if err := json.Unmarshal(raw, &file); err != nil {
		t.Fatal(err)
	}
	flow, ok := file.Flags["module.flow"]
	if !ok {
		t.Fatal("module.flow missing")
	}
	if flow.DefaultVariant != "off" {
		t.Fatalf("module.flow defaults to %q; it must stay off unless turned on", flow.DefaultVariant)
	}
}
