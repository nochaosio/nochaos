package envs

import (
	"errors"
	"reflect"
	"strings"
	"testing"
)

func TestParse(t *testing.T) {
	for raw, want := range map[string][]string{
		"":                             nil,
		"  ":                           nil,
		",":                            nil,
		"production":                   {"production"},
		" production ":                 {"production"},
		"staging,production":           {"production", "staging"},
		"staging, production ,staging": {"production", "staging"},
		"production,":                  {"production"},
		"a1,b-2,zz":                    {"a1", "b-2", "zz"},
	} {
		got, err := Parse(raw)
		if err != nil || !reflect.DeepEqual(got, want) {
			t.Errorf("Parse(%q) = %v, %v; want %v", raw, got, err, want)
		}
	}
}

func TestParseRefusesInvalidItems(t *testing.T) {
	long := strings.Repeat("a", 33)
	many := strings.Repeat("ab,", MaxItems) + "zz"
	var manyDistinct []string
	for i := 0; i <= MaxItems; i++ {
		manyDistinct = append(manyDistinct, "e"+strings.Repeat("x", i%30)+string(rune('a'+i%26)))
	}
	for _, raw := range []string{
		`a"|b`, `prod,a"|b`, "a,b c", "prod,Staging", "prod,a", "prod," + long, "1prod",
		`prod"} or vector(1) {x="`, "prod|staging", "prod;staging", "prod\nstaging", `prod\`, "prod,stag.*",
		`prod,x") OR 1=1 --`, "prod,ação", strings.Repeat("x", 2000),
	} {
		if got, err := Parse(raw); err == nil || !errors.Is(err, ErrInvalid) {
			t.Errorf("Parse(%q) = %v, %v: must fail with ErrInvalid", raw, got, err)
		}
	}
	// Duplicates collapse before the count: a long list of one name is fine.
	if got, err := Parse(many); err != nil || len(got) != 2 {
		t.Errorf("repeated names: %v %v", got, err)
	}
	if _, err := Parse(strings.Join(manyDistinct, ",")); err == nil {
		t.Errorf("more than %d distinct environments must fail", MaxItems)
	}
}

func TestParseErrorNamesTheItem(t *testing.T) {
	_, err := Parse("production,Bad")
	if err == nil || !strings.Contains(err.Error(), `"Bad"`) {
		t.Fatalf("error %v must name the invalid item", err)
	}
}

func TestStringHasMustParse(t *testing.T) {
	if String(nil) != "" || String([]string{"a1", "b2"}) != "a1,b2" {
		t.Error("String")
	}
	if !Has(nil, "x") || !Has([]string{"a1", "b2"}, "b2") || Has([]string{"a1"}, "b2") {
		t.Error("Has")
	}
	if MustParse("b2,a1") == nil || MustParse(`a"b`) != nil {
		t.Error("MustParse")
	}
}

func TestPromMatcher(t *testing.T) {
	const l = "deployment_environment_name"
	for _, tc := range []struct {
		list      []string
		matcher   string
		selector  string
		logsql    string
		logsqlFld string
	}{
		{nil, "", "", "", ""},
		{[]string{"production"}, `deployment_environment_name="production"`, `{deployment_environment_name="production"}`,
			`deployment.environment.name:="production"`, `"resource_attr:deployment.environment.name":="production"`},
		{[]string{"production", "staging"}, `deployment_environment_name=~"production|staging"`, `{deployment_environment_name=~"production|staging"}`,
			`deployment.environment.name:in("production","staging")`, `"resource_attr:deployment.environment.name":in("production","staging")`},
	} {
		if got := PromMatcher(l, tc.list); got != tc.matcher {
			t.Errorf("PromMatcher(%v) = %s", tc.list, got)
		}
		if got := PromSelector(l, tc.list); got != tc.selector {
			t.Errorf("PromSelector(%v) = %s", tc.list, got)
		}
		if got := LogsQLFilter("deployment.environment.name", tc.list); got != tc.logsql {
			t.Errorf("LogsQLFilter(%v) = %s", tc.list, got)
		}
		if got := LogsQLFilter(`"resource_attr:deployment.environment.name"`, tc.list); got != tc.logsqlFld {
			t.Errorf("LogsQLFilter quoted field (%v) = %s", tc.list, got)
		}
	}
}

// The renderers never let a value out of its string literal, even when
// called with a list that did not go through Parse.
func TestRenderersEscapeUnvalidatedValues(t *testing.T) {
	evil := []string{`a"|b`, `c\`, "d.*"}
	if got := PromMatcher("l", evil); got != `l=~"a\"\\|b|c\\\\|d\\.\\*"` {
		t.Errorf("PromMatcher %s", got)
	}
	if got := PromMatcher("l", evil[:1]); got != `l="a\"|b"` {
		t.Errorf("PromMatcher one %s", got)
	}
	if got := LogsQLFilter("f", evil); got != `f:in("a\"|b","c\\","d.*")` {
		t.Errorf("LogsQLFilter %s", got)
	}
	params := map[string]string{}
	if got := ClickHouseFilter("environment", "env", evil, params); got != "environment IN ({env0:String}, {env1:String}, {env2:String})" ||
		params["env0"] != `a"|b` || params["env2"] != "d.*" {
		t.Errorf("ClickHouseFilter %s %v", got, params)
	}
}

func TestClickHouseFilter(t *testing.T) {
	params := map[string]string{}
	if got := ClickHouseFilter("environment", "env", nil, params); got != "" || len(params) != 0 {
		t.Errorf("none: %q %v", got, params)
	}
	if got := ClickHouseFilter("environment", "env", []string{"production"}, params); got != "environment = {env:String}" || params["env"] != "production" {
		t.Errorf("one: %q %v", got, params)
	}
	params = map[string]string{}
	got := ClickHouseFilter("environment", "env", []string{"production", "staging"}, params)
	if got != "environment IN ({env0:String}, {env1:String})" || !reflect.DeepEqual(params, map[string]string{"env0": "production", "env1": "staging"}) {
		t.Errorf("two: %q %v", got, params)
	}
}

func TestSQLArg(t *testing.T) {
	if a := SQLArg(nil); a == nil || len(a) != 0 {
		t.Errorf("nil list must be an empty, non-nil array: %#v", a)
	}
	if a := SQLArg([]string{"a1"}); !reflect.DeepEqual(a, []string{"a1"}) {
		t.Errorf("%v", a)
	}
}
