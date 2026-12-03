package api

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"github.com/nochaosio/nochaos/apps/services/internal/features"
)

// The embedded Grafana reaches every store of the tenant through its
// datasources. A member whose access profile closes a module (or an account
// without it) must not read that store through Grafana either: the same rule
// as the API routes of the module, applied to the datasource of each call.

// grafanaDatasourceModule is the module behind each provisioned datasource
// (uids of infra/charts/tenant-stack/templates/grafana.yaml).
var grafanaDatasourceModule = map[string]features.Module{
	"metrics": features.Metrics,
	"logs":    features.Logs,
	"traces":  features.APM,
	"events":  features.Events,
}

// grafanaQueryBody caps how much of a query request is read to find its
// datasources; a larger one is refused for a restricted session.
const grafanaQueryBody = 1 << 20

// grafanaTargets tells which datasources a Grafana request reads. unknown is
// true when the request reads a datasource this code cannot name (a numeric
// id, a live stream, a body it cannot parse): a restricted session is then
// refused instead of trusted. The body of a query is read and put back.
func grafanaTargets(r *http.Request) (uids []string, unknown bool) {
	if strings.Contains(strings.ToLower(r.URL.RawPath), "%2f") {
		return nil, true // an encoded slash can hide a datasource path from this check
	}
	p := strings.TrimPrefix(r.URL.Path, "/grafana")
	seg := strings.Split(strings.Trim(p, "/"), "/")
	at := func(i int) string {
		if i < len(seg) {
			return seg[i]
		}
		return ""
	}
	switch at(0) {
	case "apis":
		// Grafana's Kubernetes-style APIs. Only the query and datasource
		// groups read a store; the others (dashboards, folders...) do not.
		group := at(1)
		if !strings.HasPrefix(group, "query.grafana.app") && !strings.Contains(group, "datasource.grafana.app") {
			return nil, false
		}
		if i := slices.Index(seg, "datasources"); i >= 0 && i+1 < len(seg) && seg[i+1] != "" {
			uids = append(uids, seg[i+1])
		}
		if r.Body != nil && r.Method != http.MethodGet {
			q, unk := grafanaQueryUIDs(r)
			uids, unknown = append(uids, q...), unk
		}
		return uids, unknown || len(uids) == 0
	case "api":
	default:
		return nil, false
	}
	switch at(1) {
	case "live":
		return nil, true
	case "datasources":
		switch {
		case at(2) == "proxy" && at(3) == "uid" && at(4) != "":
			return []string{at(4)}, false
		case at(2) == "uid" && at(3) != "":
			return []string{at(3)}, false
		case at(2) == "proxy" && at(3) != "":
			return nil, true // by numeric id
		}
		if _, err := strconv.Atoi(at(2)); err == nil && at(3) != "" {
			return nil, true // /api/datasources/<id>/resources, /health
		}
		return nil, false
	case "prometheus", "ruler", "alertmanager":
		// Alerting proxies a datasource's rules and alerts by its uid;
		// "grafana" is Grafana's own alerting database.
		if at(2) == "" || at(2) == "grafana" {
			return nil, false
		}
		return []string{at(2)}, false
	case "v1":
		// Alert rule previews (/api/v1/eval, /api/v1/rule/test) run queries.
		if at(2) == "eval" || at(2) == "rule" {
			return nil, true
		}
		return nil, false
	case "ds", "tsdb":
		if at(2) != "query" || r.Body == nil {
			return nil, false
		}
		return grafanaQueryUIDs(r)
	}
	return nil, false
}

// grafanaQueryUIDs reads the datasources of a query body ({"queries": [...]})
// and puts the body back. Keys are matched exactly: Go's encoding/json would
// also take "Datasource" or "QUERIES", which Grafana may read differently, so
// such a key makes the request unknown instead of trusted.
func grafanaQueryUIDs(r *http.Request) (uids []string, unknown bool) {
	raw, err := io.ReadAll(io.LimitReader(r.Body, grafanaQueryBody+1))
	r.Body = io.NopCloser(bytes.NewReader(raw))
	if err != nil || len(raw) > grafanaQueryBody {
		return nil, true
	}
	var top map[string]json.RawMessage
	if json.Unmarshal(raw, &top) != nil || inexactKey(top, "queries") {
		return nil, true
	}
	var queries []map[string]json.RawMessage
	if q, ok := top["queries"]; ok && json.Unmarshal(q, &queries) != nil {
		return nil, true
	}
	for _, q := range queries {
		if inexactKey(q, "datasource", "datasourceid") {
			return nil, true
		}
		ds, hasDS := q["datasource"]
		if !hasDS || string(ds) == "null" {
			// By numeric id, or Grafana's default datasource: not nameable here.
			unknown = true
			continue
		}
		var ref map[string]json.RawMessage
		var name string
		switch {
		case json.Unmarshal(ds, &ref) == nil:
			var uid string
			if inexactKey(ref, "uid") || json.Unmarshal(ref["uid"], &uid) != nil || uid == "" {
				unknown = true
				continue
			}
			uids = append(uids, uid)
		case json.Unmarshal(ds, &name) == nil && name != "":
			uids = append(uids, name) // the legacy form names the datasource
		default:
			unknown = true
		}
	}
	return uids, unknown
}

// inexactKey reports whether m has a key equal to one of names in another
// case ("Datasource" for "datasource"; names are lower case). The exact
// "datasourceId" spelling is allowed for "datasourceid".
func inexactKey(m map[string]json.RawMessage, names ...string) bool {
	for k := range m {
		l := strings.ToLower(k)
		for _, n := range names {
			if l == n && k != n && !(n == "datasourceid" && k == "datasourceId") {
				return true
			}
		}
	}
	return false
}

// grafanaDenied is the message when the session may not make this Grafana
// request, "" when it may.
func (s *Server) grafanaDenied(r *http.Request, sess Session) string {
	set := s.modules(r.Context(), sess)
	restricted := false
	for _, m := range grafanaDatasourceModule {
		if !set.On(m) {
			restricted = true
		}
	}
	if !restricted {
		return ""
	}
	uids, unknown := grafanaTargets(r)
	for _, uid := range uids {
		if m, ok := grafanaDatasourceModule[strings.ToLower(uid)]; ok && !set.On(m) {
			return "this account or your access profile has no access to " + string(m)
		}
	}
	if unknown {
		return "this request reads a datasource that cannot be checked against your access; use the explorers of the portal"
	}
	return ""
}
