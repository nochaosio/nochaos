package api

import (
	"flag"
	"os"
	"reflect"
	"runtime"
	"sort"
	"strings"
	"testing"

	"github.com/nochaosio/nochaos/apps/services/pkg/edition"
)

var updateRoutes = flag.Bool("update-routes", false, "rewrite testdata/routes.golden and testdata/routes.community.golden")

// handlerName is the method or function behind a handler value:
// "(*Server).signup-fm" becomes "signup".
func handlerName(v any) string {
	rv := reflect.ValueOf(v)
	if rv.Kind() != reflect.Func {
		return reflect.TypeOf(v).String()
	}
	n := runtime.FuncForPC(rv.Pointer()).Name()
	n = n[strings.LastIndex(n, "/")+1:]
	n = strings.TrimPrefix(n, "api.")
	n = strings.TrimPrefix(n, "(*Server).")
	return strings.TrimSuffix(n, "-fm")
}

// TestRouteTable pins every route, the middleware it runs behind and its
// handler, in each edition. A route change is a reviewed change of
// testdata/routes.golden (cloud) and testdata/routes.community.golden:
// go test ./internal/api -run TestRouteTable -update-routes
//
// The cloud table holds the platform's routes only: the routes of API
// extensions are listed and tested where they are built.
func TestRouteTable(t *testing.T) {
	for ed, golden := range map[edition.Edition]string{edition.Cloud: "testdata/routes.golden", edition.Community: "testdata/routes.community.golden"} {
		t.Run(string(ed), func(t *testing.T) { checkRouteTable(t, ed, golden) })
	}
}

func checkRouteTable(t *testing.T, ed edition.Edition, golden string) {
	s := editionServer(ed)
	var lines []string
	s.routeSeen = func(pattern string, registered, inner any) {
		mw, h := "public", handlerName(registered)
		if inner != nil {
			mw, h = handlerName(registered), handlerName(inner)
		}
		lines = append(lines, pattern+" | "+mw+" | "+h)
	}
	_ = s.Handler()
	sort.Strings(lines)
	got := strings.Join(lines, "\n") + "\n"

	if *updateRoutes {
		if err := os.WriteFile(golden, []byte(got), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	want, err := os.ReadFile(golden)
	if err != nil {
		t.Fatal(err)
	}
	if got != string(want) {
		t.Errorf("route table changed (run with -update-routes after review):\n got:\n%s\nwant:\n%s", got, want)
	}
}
