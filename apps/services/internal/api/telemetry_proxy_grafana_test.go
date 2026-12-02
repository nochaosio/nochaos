package api

import (
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
)

// Which datasources a Grafana request reads, in every form Grafana uses.
func TestGrafanaTargets(t *testing.T) {
	cases := []struct {
		name, method, target, body string
		uids                       []string
		unknown                    bool
	}{
		{"page", "GET", "/grafana/explore", "", nil, false},
		{"datasource list", "GET", "/grafana/api/datasources", "", nil, false},
		{"proxy by uid", "GET", "/grafana/api/datasources/proxy/uid/metrics/api/v1/query?query=up", "", []string{"metrics"}, false},
		{"resources by uid", "GET", "/grafana/api/datasources/uid/logs/resources/select/logsql/field_names", "", []string{"logs"}, false},
		{"health by uid", "GET", "/grafana/api/datasources/uid/traces/health", "", []string{"traces"}, false},
		{"proxy by numeric id", "GET", "/grafana/api/datasources/proxy/1/api/v1/query", "", nil, true},
		{"resources by numeric id", "GET", "/grafana/api/datasources/1/resources/x", "", nil, true},
		{"live stream", "GET", "/grafana/api/live/ws", "", nil, true},
		{"encoded slash", "GET", "/grafana/api/datasources/proxy%2fuid%2fmetrics/x", "", nil, true},
		{"query by uid", "POST", "/grafana/api/ds/query", `{"queries":[{"refId":"A","datasource":{"uid":"metrics","type":"prometheus"}},{"refId":"B","datasource":{"uid":"logs"}}]}`, []string{"metrics", "logs"}, false},
		{"query by name", "POST", "/grafana/api/ds/query", `{"queries":[{"datasource":"events"}]}`, []string{"events"}, false},
		{"query by numeric id", "POST", "/grafana/api/ds/query", `{"queries":[{"datasourceId":1}]}`, nil, true},
		{"expression only", "POST", "/grafana/api/ds/query", `{"queries":[{"datasource":{"uid":"__expr__"}}]}`, []string{"__expr__"}, false},
		{"not JSON", "POST", "/grafana/api/ds/query", `queries=`, nil, true},
		{"too large", "POST", "/grafana/api/ds/query", `{"queries":[],"pad":"` + strings.Repeat("a", grafanaQueryBody) + `"}`, nil, true},
		{"old query endpoint", "POST", "/grafana/api/tsdb/query", `{"queries":[{"datasource":{"uid":"traces"}}]}`, []string{"traces"}, false},
	}
	for _, c := range cases {
		var body io.Reader
		if c.body != "" {
			body = strings.NewReader(c.body)
		}
		r := httptest.NewRequest(c.method, c.target, body)
		uids, unknown := grafanaTargets(r)
		if !slices.Equal(uids, c.uids) || unknown != c.unknown {
			t.Errorf("%s: got %v unknown=%v, want %v unknown=%v", c.name, uids, unknown, c.uids, c.unknown)
		}
		if c.body != "" && len(c.body) <= grafanaQueryBody {
			if again, _ := io.ReadAll(r.Body); string(again) != c.body {
				t.Errorf("%s: the body was not put back for the proxy", c.name)
			}
		}
	}
}

// Every provisioned datasource is tied to a module, so none is left open.
func TestGrafanaDatasourcesHaveAModule(t *testing.T) {
	for _, uid := range []string{"metrics", "logs", "traces", "events"} {
		if _, ok := grafanaDatasourceModule[uid]; !ok {
			t.Errorf("datasource %q has no module", uid)
		}
	}
	_ = http.MethodGet
}
