package api

import (
	"net/http"

	"github.com/nochaosio/nochaos/apps/services/internal/envs"
)

// The env filter of the read routes is one environment or a comma-separated
// list of them (?env=production,staging, or "env" in a JSON body); empty
// means every environment. Package envs parses and validates it and renders
// it per backend; an invalid item answers 400.

// queryEnvs parses ?env=. On an invalid list it writes the 400 and returns
// false.
func queryEnvs(w http.ResponseWriter, r *http.Request) ([]string, bool) {
	list, err := envs.Parse(r.URL.Query().Get("env"))
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return nil, false
	}
	return list, true
}

// scopeEnvs is the environment scope of a raw store query: an MCP key's own
// environment always wins, otherwise the env parameter (none: every
// environment of the account).
func scopeEnvs(w http.ResponseWriter, r *http.Request, sess Session) ([]string, bool) {
	if list := mcpEnvs(sess); list != nil {
		return list, true
	}
	return queryEnvs(w, r)
}

// envSel is the PromQL matcher to append to a selector (",label=..."), or ""
// for every environment.
func envSel(list []string) string {
	if m := envs.PromMatcher(lEnv, list); m != "" {
		return "," + m
	}
	return ""
}

// withEnv narrows a PromQL selector to the environments of list, if any.
func withEnv(sel string, list []string) string { return sel + envSel(list) }

// sqlEnvs is the PostgreSQL text[] argument for an env list (never nil): use
// it as (coalesce(cardinality($n::text[]), 0) = 0 OR col = ANY($n::text[])).
func sqlEnvs(list []string) []string { return envs.SQLArg(list) }
