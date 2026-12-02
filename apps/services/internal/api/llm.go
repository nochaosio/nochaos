package api

import (
	"context"
	"errors"
	"net/http"
	"regexp"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/backends"
	"github.com/nochaosio/nochaos/apps/services/internal/envs"
	"github.com/nochaosio/nochaos/apps/services/internal/llm"
	"golang.org/x/sync/errgroup"
)

// AI observability (docs/llm.md): LLM and agent calls read from the tenant's
// own spans (GenAI semantic conventions), priced with the account's catalog.
// The llm module flag gates every route (auth_modules.go).

const llmBudget = 12 * time.Second

func (s *Server) llmClient() *llm.Client {
	return &llm.Client{HTTP: s.client, URL: func(t string) string { return s.backendURL(backends.Traces.Name, t) }}
}

func (s *Server) llmStore() *llm.Store { return &llm.Store{DB: s.store.DB} }

var llmName = regexp.MustCompile(`^[^"\\\x00-\x1f]{1,200}$`)

// llmFilter reads env, service and model; ok is false after answering 400.
func llmFilter(w http.ResponseWriter, r *http.Request) (llm.Filter, bool) {
	in := r.URL.Query()
	f := llm.Filter{Service: in.Get("service"), Model: in.Get("model")}
	for _, v := range []string{f.Service, f.Model} {
		if v != "" && !llmName.MatchString(v) {
			writeError(w, http.StatusBadRequest, "service and model must be plain names up to 200 characters")
			return f, false
		}
	}
	list, err := envs.Parse(in.Get("env"))
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return f, false
	}
	f.Envs = list
	return f, true
}

// llmError answers a failed traces query.
func (s *Server) llmError(w http.ResponseWriter, err error) {
	var st *llm.StatusError
	switch {
	case errors.Is(err, llm.ErrTooBroad):
		s.backendError(w, "traces", errQueryTooBroad)
	case errors.As(err, &st):
		s.backendError(w, "traces", &backendStatusError{Backend: "traces", Code: st.Code})
	default:
		s.backendError(w, "traces", err)
	}
}

// llmOverview answers GET /api/llm/overview: totals, breakdowns, content
// capture, advice and the month's budget.
func (s *Server) llmOverview(w http.ResponseWriter, r *http.Request, sess Session) {
	key, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	f, ok := llmFilter(w, r)
	if !ok {
		return
	}
	st := s.llmStore()
	settings, err := st.Settings(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	cat, err := st.Catalog(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), llmBudget)
	defer cancel()
	c := s.llmClient()
	end := time.Now()
	start := end.Add(-rng)
	var breakdown, latency, overall []llm.Row
	g, gctx := errgroup.WithContext(ctx)
	g.Go(func() (err error) {
		breakdown, err = c.Query(gctx, sess.TenantID, llm.BreakdownQuery(f, settings.Attribution), start, end, 0)
		return err
	})
	g.Go(func() (err error) {
		latency, err = c.Query(gctx, sess.TenantID, llm.LatencyQuery(f), start, end, 0)
		return err
	})
	g.Go(func() (err error) {
		overall, err = c.Query(gctx, sess.TenantID, llm.OverallLatencyQuery(f), start, end, 1)
		return err
	})
	if err := g.Wait(); err != nil {
		s.llmError(w, err)
		return
	}
	var all llm.Row
	if len(overall) > 0 {
		all = overall[0]
	}
	ov := llm.BuildOverview(cat, breakdown, latency, all, settings.Attribution, rng)
	writeJSON(w, http.StatusOK, map[string]any{
		"range": key, "overview": ov, "budget": s.llmBudget(ctx, sess.TenantID, cat, settings, f),
		"attribution": settings.Attribution, "prices_as_of": llm.PricesAsOf,
	})
}

// Budget is the month so far against the monthly budget.
type llmBudgetState struct {
	MonthlyUSD   float64 `json:"monthly_usd"`
	SpentUSD     float64 `json:"spent_usd"`
	ProjectedUSD float64 `json:"projected_usd"`
	Since        string  `json:"since"`
	// Partial: the month starts before the data the account keeps.
	Partial bool   `json:"partial,omitempty"`
	Error   string `json:"error,omitempty"`
}

// llmBudget prices the calendar month so far (UTC) and projects it to the
// end of the month at the same pace. Only with a budget set: it is one more
// query over up to a month of spans.
func (s *Server) llmBudget(ctx context.Context, tenant string, cat llm.Catalog, st llm.Settings, f llm.Filter) *llmBudgetState {
	if st.MonthlyBudget <= 0 || f.Service != "" || f.Model != "" {
		return nil
	}
	now := time.Now().UTC()
	month := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	b := &llmBudgetState{MonthlyUSD: st.MonthlyBudget, Since: month.Format(time.RFC3339)}
	rows, err := s.llmClient().Query(ctx, tenant, llm.CostQuery(llm.Filter{Env: f.Env, Envs: f.Envs}), month, now, 0)
	if err != nil {
		b.Error = "the month could not be priced: " + err.Error()
		return b
	}
	b.SpentUSD, _, _, _ = llm.PriceRows(cat, rows)
	elapsed := now.Sub(month)
	total := month.AddDate(0, 1, 0).Sub(month)
	if elapsed > time.Hour {
		b.ProjectedUSD = b.SpentUSD * float64(total) / float64(elapsed)
	} else {
		b.ProjectedUSD = b.SpentUSD
	}
	return b
}

// llmTimeline answers GET /api/llm/timeline: cost per model, calls and
// tokens over the range.
func (s *Server) llmTimeline(w http.ResponseWriter, r *http.Request, sess Session) {
	_, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	f, ok := llmFilter(w, r)
	if !ok {
		return
	}
	cat, err := s.llmStore().Catalog(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), llmBudget)
	defer cancel()
	step, stepQ := llm.Step(rng)
	end := time.Now().Truncate(step).Add(step)
	rows, err := s.llmClient().Query(ctx, sess.TenantID, llm.SeriesQuery(f, stepQ), end.Add(-rng), end, 0)
	if err != nil {
		s.llmError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, llm.BuildTimeline(cat, rows, step))
}

const llmRunsLimit = 50

// llmRuns answers GET /api/llm/runs: the most expensive and the busiest
// traces with GenAI calls, the tools agents call in loops and runaway runs.
func (s *Server) llmRuns(w http.ResponseWriter, r *http.Request, sess Session) {
	_, rng, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	f, ok := llmFilter(w, r)
	if !ok {
		return
	}
	st := s.llmStore()
	settings, err := st.Settings(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	cat, err := st.Catalog(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), llmBudget)
	defer cancel()
	c := s.llmClient()
	end := time.Now()
	start := end.Add(-rng)
	var byTokens, byCalls, loops []llm.Row
	g, gctx := errgroup.WithContext(ctx)
	g.Go(func() (err error) {
		byTokens, err = c.Query(gctx, sess.TenantID, llm.RunsQuery(f, "tok", llmRunsLimit), start, end, llmRunsLimit)
		return err
	})
	g.Go(func() (err error) {
		byCalls, err = c.Query(gctx, sess.TenantID, llm.RunsQuery(f, "llm_calls", llmRunsLimit), start, end, llmRunsLimit)
		return err
	})
	g.Go(func() (err error) {
		loops, err = c.Query(gctx, sess.TenantID, llm.LoopQuery(f, settings.LoopToolCalls, llmRunsLimit), start, end, llmRunsLimit)
		return err
	})
	if err := g.Wait(); err != nil {
		s.llmError(w, err)
		return
	}
	ids := map[string]bool{}
	for _, rows := range [][]llm.Row{byTokens, byCalls} {
		for _, row := range rows {
			ids[row["trace_id"]] = true
		}
	}
	var costRows []llm.Row
	if len(ids) > 0 {
		list := make([]string, 0, len(ids))
		for id := range ids {
			list = append(list, id)
		}
		costRows, err = c.Query(ctx, sess.TenantID, llm.RunCostQuery(f, list), start, end, 0)
		if err != nil {
			s.llmError(w, err)
			return
		}
	}
	writeJSON(w, http.StatusOK, llm.BuildRuns(cat, byTokens, byCalls, costRows, loops, settings.LoopToolCalls, settings.RunawayCalls, llmRunsLimit))
}

// llmSettingsGet answers GET /api/llm/settings: settings and the price catalog.
func (s *Server) llmSettingsGet(w http.ResponseWriter, r *http.Request, sess Session) {
	st := s.llmStore()
	settings, err := st.Settings(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	cat, err := st.Catalog(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"settings": settings, "prices": cat.Entries(), "prices_as_of": llm.PricesAsOf, "max_prices": llm.MaxPrices})
}

func (s *Server) llmSaveError(w http.ResponseWriter, err error) {
	var ve llm.ValidationError
	if errors.As(err, &ve) {
		writeError(w, http.StatusBadRequest, ve.Msg)
		return
	}
	s.internalError(w, err)
}

// llmSettingsPut answers PUT /api/llm/settings (admin).
func (s *Server) llmSettingsPut(w http.ResponseWriter, r *http.Request, sess Session) {
	var in llm.Settings
	if err := readJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	out, err := s.llmStore().SaveSettings(r.Context(), sess.TenantID, in)
	if err != nil {
		s.llmSaveError(w, err)
		return
	}
	s.audit(r, sess, "llm.settings_update", auditTarget{Type: "llm_settings"}, map[string]any{
		"attribution": out.Attribution, "monthly_budget_usd": out.MonthlyBudget,
		"loop_tool_calls": out.LoopToolCalls, "runaway_calls": out.RunawayCalls})
	writeJSON(w, http.StatusOK, out)
}

// llmPricePut answers PUT /api/llm/prices: adds or replaces one of the
// account's prices (admin).
func (s *Server) llmPricePut(w http.ResponseWriter, r *http.Request, sess Session) {
	var in llm.Price
	if err := readJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	out, err := s.llmStore().SavePrice(r.Context(), sess.TenantID, in)
	if err != nil {
		s.llmSaveError(w, err)
		return
	}
	details := map[string]any{"provider": out.Provider, "input": out.Input, "output": out.Output, "replaces_list": out.ReplacesList}
	if out.CacheRead != nil {
		details["cache_read"] = *out.CacheRead
	}
	if out.CacheWrite != nil {
		details["cache_write"] = *out.CacheWrite
	}
	s.audit(r, sess, "llm.price_set", auditTarget{Type: "llm_price", ID: out.Model, Label: out.Model}, details)
	writeJSON(w, http.StatusOK, out)
}

// llmPriceDelete answers DELETE /api/llm/prices/{model} (admin): the model
// goes back to its built-in price, if it has one.
func (s *Server) llmPriceDelete(w http.ResponseWriter, r *http.Request, sess Session) {
	ok, err := s.llmStore().DeletePrice(r.Context(), sess.TenantID, r.PathValue("model"))
	if err != nil {
		s.internalError(w, err)
		return
	}
	if !ok {
		writeError(w, http.StatusNotFound, "no price of your own for this model")
		return
	}
	s.audit(r, sess, "llm.price_delete", auditTarget{Type: "llm_price", ID: r.PathValue("model"), Label: r.PathValue("model")}, nil)
	w.WriteHeader(http.StatusNoContent)
}
