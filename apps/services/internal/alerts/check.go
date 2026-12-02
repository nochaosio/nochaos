package alerts

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/backends"
)

// CheckTimeout bounds the query check a save runs.
const CheckTimeout = 5 * time.Second

// CheckQuery runs a metrics (MetricsQL, a superset of PromQL) or logs
// (LogsQL) rule's query once against the rule's tenant backend, so a query
// the backend cannot parse is refused on save instead of sitting in Error.
// Only a 400 or 422 answer (the backends' parse and query errors) becomes a
// ValidationError carrying the backend's message; an unreachable or slow
// backend, a 5xx or any other answer lets the save go through, and the
// evaluator reports the problem later as before. Other kinds have no query
// language (events rules are parameterised) and are not checked.
// Call it after Validate.
func (e *Evaluator) CheckQuery(ctx context.Context, r *Rule) error {
	var u string
	switch r.Kind {
	case KindMetrics:
		u = e.URL(backends.Metrics, r.TenantID) + "/api/v1/query?" + url.Values{
			"query": {r.Config.Query}, "time": {strconv.FormatInt(time.Now().Unix(), 10)}}.Encode()
	case KindLogs:
		// The same wrapping as the evaluator, over one second: parsing does
		// not depend on the window and the check stays cheap.
		probe := *r
		probe.WindowS = 1
		q, err := LogsQuery(&probe)
		if err != nil {
			return ValidationError{Msg: err.Error()}
		}
		u = e.URL(backends.Logs, r.TenantID) + "/select/logsql/stats_query?" + url.Values{
			"query": {q}, "time": {strconv.FormatInt(time.Now().Unix(), 10)}}.Encode()
	default:
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, CheckTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil
	}
	resp, err := e.HTTP.Do(req)
	if err != nil {
		return nil // unreachable: never block a save on it
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest && resp.StatusCode != http.StatusUnprocessableEntity {
		return nil
	}
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<10))
	msg := strings.TrimSpace(string(body))
	var js struct {
		Error string `json:"error"`
	}
	if json.Unmarshal(body, &js) == nil && js.Error != "" {
		msg = js.Error
	}
	if msg == "" {
		msg = http.StatusText(resp.StatusCode)
	}
	what := "metrics"
	if r.Kind == KindLogs {
		what = "logs"
	}
	return ValidationError{Msg: "invalid query: the " + what + " backend answered: " + truncate(msg, 300)}
}
