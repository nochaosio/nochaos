// Package envs parses the env filter of the read API, a comma-separated list
// of environment names ("production,staging"; empty means every environment),
// and renders it for each backend: PromQL and VictoriaMetrics selectors,
// LogsQL filters and SQL arguments. Every name is validated with the rule
// environments are created with (signals.ValidEnvironment: lowercase letters,
// digits and dashes), so no rendered filter can carry a quote, a pipe or a
// comma; the renderers still quote and escape every value.
package envs

import (
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"

	"errors"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// MaxItems bounds a list, so a filter cannot grow a backend query without
// limit. It is far above any plan's environment count.
const MaxItems = 32

// maxRaw bounds the raw parameter before it is split.
const maxRaw = MaxItems * 40

// ErrInvalid is wrapped by every Parse error.
var ErrInvalid = errors.New("env must be one environment name or a comma-separated list of them (2-32 chars: lowercase letters, digits and dashes, starting with a letter)")

// Parse splits raw on commas, trims each item, drops empty items and
// duplicates, validates every name and sorts the result. An empty raw (or
// one with only empty items) yields nil: every environment.
func Parse(raw string) ([]string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, nil
	}
	if len(raw) > maxRaw {
		return nil, fmt.Errorf("%w; at most %d environments", ErrInvalid, MaxItems)
	}
	seen := map[string]bool{}
	var out []string
	for _, item := range strings.Split(raw, ",") {
		item = strings.TrimSpace(item)
		if item == "" || seen[item] {
			continue
		}
		if !signals.ValidEnvironment(item) {
			return nil, fmt.Errorf("%w; %s is not a valid name", ErrInvalid, strconv.Quote(item))
		}
		seen[item] = true
		out = append(out, item)
	}
	if len(out) > MaxItems {
		return nil, fmt.Errorf("%w; at most %d environments", ErrInvalid, MaxItems)
	}
	sort.Strings(out)
	return out, nil
}

// MustParse parses a list that was already validated (a cache key built from
// String); an invalid one yields nil.
func MustParse(raw string) []string {
	l, err := Parse(raw)
	if err != nil {
		return nil
	}
	return l
}

// String is the normalized list as the API echoes it and as cache keys hold
// it: sorted, comma-separated, "" for every environment.
func String(list []string) string { return strings.Join(list, ",") }

// Has reports whether name passes the filter (an empty list passes all).
func Has(list []string, name string) bool {
	if len(list) == 0 {
		return true
	}
	for _, e := range list {
		if e == name {
			return true
		}
	}
	return false
}

// quotePromLabel escapes a value for a PromQL string literal.
func quotePromLabel(v string) string {
	r := strings.NewReplacer(`\`, `\\`, `"`, `\"`, "\n", `\n`)
	return `"` + r.Replace(v) + `"`
}

// PromMatcher is the PromQL label matcher for list: label="a" for one name,
// label=~"a|b" for several (each name regexp-quoted), "" for none.
func PromMatcher(label string, list []string) string {
	switch len(list) {
	case 0:
		return ""
	case 1:
		return label + "=" + quotePromLabel(list[0])
	}
	alts := make([]string, len(list))
	for i, e := range list {
		alts[i] = regexp.QuoteMeta(e)
	}
	return label + "=~" + quotePromLabel(strings.Join(alts, "|"))
}

// PromSelector is PromMatcher wrapped as a series selector ({...}), the form
// VictoriaMetrics' extra_filters[] takes; "" for none.
func PromSelector(label string, list []string) string {
	m := PromMatcher(label, list)
	if m == "" {
		return ""
	}
	return "{" + m + "}"
}

// LogsQLFilter is the LogsQL filter for list on field: field:="a" for one
// name, field:in("a","b") for several (exact matches), "" for none.
func LogsQLFilter(field string, list []string) string {
	switch len(list) {
	case 0:
		return ""
	case 1:
		return field + ":=" + strconv.Quote(list[0])
	}
	q := make([]string, len(list))
	for i, e := range list {
		q[i] = strconv.Quote(e)
	}
	return field + ":in(" + strings.Join(q, ",") + ")"
}

// ClickHouseFilter is a ClickHouse predicate on col for list with bound
// query parameters only (never interpolated values): col = {name:String}
// for one name, col IN ({name0:String}, {name1:String}, ...) for several.
// The parameters to bind are added to params. "" for none.
func ClickHouseFilter(col, name string, list []string, params map[string]string) string {
	switch len(list) {
	case 0:
		return ""
	case 1:
		params[name] = list[0]
		return col + " = {" + name + ":String}"
	}
	ph := make([]string, len(list))
	for i, e := range list {
		p := name + strconv.Itoa(i)
		params[p] = e
		ph[i] = "{" + p + ":String}"
	}
	return col + " IN (" + strings.Join(ph, ", ") + ")"
}

// SQLArg is the argument for a PostgreSQL text[] parameter used as
// (coalesce(cardinality($n::text[]), 0) = 0 OR col = ANY($n::text[])):
// never nil, so an empty list is '{}' and matches every row.
func SQLArg(list []string) []string {
	if list == nil {
		return []string{}
	}
	return list
}
