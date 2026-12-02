package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sort"
	"strings"

	"github.com/nochaosio/nochaos/apps/services/internal/audit"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

// configRoutes: configuration as code (docs/config-as-code.md). Export is
// open to viewers; plan and apply need the member role (roles.go) and, for
// notification channels, admin. Each kind answers only while its module is on.
func (s *Server) configRoutes(rt routes) {
	rt.authed("GET /api/config/export", s.configExport)
	rt.authed("GET /api/config/schema", s.configSchemaGet)
	rt.authed("POST /api/config/plan", s.configPlan)
	rt.authed("POST /api/config/apply", s.configApply)
	// Keys for CI (config_keys.go); a configuration key cannot call these.
	rt.authed("GET /api/config/keys", s.configKeysList)
	rt.authed("POST /api/config/keys", s.configKeyCreate)
	rt.authed("DELETE /api/config/keys/{id}", s.configKeyRevoke)
}

// configRequest is the body of plan and apply.
type configRequest struct {
	Format   string `json:"format"`   // yaml | json ("" guesses)
	Document string `json:"document"` // the text
	// Prune deletes the stored resources of the document's kinds (and of
	// Kinds) that the document does not have.
	Prune  bool     `json:"prune"`
	Kinds  []string `json:"kinds"`
	DryRun bool     `json:"dry_run"` // apply: run everything, then roll back
}

// configAction is one line of a plan.
type configAction struct {
	Document int            `json:"document,omitempty"`
	Kind     string         `json:"kind"`
	Name     string         `json:"name"`
	ID       string         `json:"id,omitempty"`
	Action   string         `json:"action"` // create | update | delete | unchanged
	Changes  []configChange `json:"changes,omitempty"`
}

type configPlanResult struct {
	Items   []configAction `json:"items"`
	Summary map[string]int `json:"summary"`
	// desired and deletes drive the apply.
	desired []*configDesired
	deletes []*configItem
	delKind map[*configItem]*configKind
}

// newConfigEnv starts a plan, an export or an apply for the session.
func (s *Server) newConfigEnv(ctx context.Context, sess Session) *configEnv {
	return &configEnv{ctx: ctx, s: s, sess: sess, set: s.modules(ctx, sess),
		items: map[string][]*configItem{}, desired: map[string]map[string]*configDesired{}, ids: map[string]map[string]string{}}
}

// kindOn tells whether the kind's module is on for the account.
func (e *configEnv) kindOn(k *configKind) bool { return k.Module == "" || e.set.On(k.Module) }

// load reads every stored resource of the kinds that are on, in order, and
// gives each its metadata.name: the stored one, else one derived from its
// title (unique in the kind's namespace).
func (e *configEnv) load() error {
	stamps := map[string]map[string]string{}
	taken := map[string]map[string]bool{}
	for _, k := range configKinds {
		if !e.kindOn(k) {
			continue
		}
		ns := configNamespace(k.Kind)
		if _, ok := stamps[ns]; !ok {
			st, err := map[string]string{}, error(nil)
			if e.loadKind == nil {
				st, err = e.stampedNames(k.Table)
			}
			if err != nil {
				return err
			}
			stamps[ns] = st
			taken[ns] = map[string]bool{}
			for _, n := range st {
				taken[ns][n] = true
			}
		}
		load := k.load
		if e.loadKind != nil {
			load = func(*configEnv) ([]*configItem, error) { return e.loadKind(k) }
		}
		items, err := load(e)
		if err != nil {
			return fmt.Errorf("load %s: %w", k.Kind, err)
		}
		e.ids[k.Kind] = map[string]string{}
		for _, it := range items {
			if n := stamps[ns][it.ID]; n != "" {
				it.Name, it.Stamped = n, true
			}
			if it.Name != "" {
				taken[ns][it.Name] = true
			}
		}
		for _, it := range items {
			if it.Name == "" {
				it.Name = uniqueSlug(slugify(it.Label), taken[ns])
			}
			taken[ns][it.Name] = true
			e.ids[k.Kind][it.Name] = it.ID
		}
		e.items[k.Kind] = items
		if k == channelKind {
			e.fillChannelPlaceholders()
		}
	}
	return nil
}

// plan compares the document with what is stored. errs are the person's to
// fix; err is internal.
func (e *configEnv) plan(req configRequest) (*configPlanResult, []configError, error) {
	docs, errs := parseConfig(req.Format, req.Document)
	if len(docs) == 0 && len(errs) > 0 {
		return nil, errs, nil
	}
	for _, name := range req.Kinds {
		if configKindOf(name) == nil {
			errs = append(errs, configError{Field: "kinds", Message: fmt.Sprintf("unknown kind %q", name)})
		}
	}
	if err := e.load(); err != nil {
		return nil, nil, err
	}
	// Register every desired name first: references may point forward.
	var desired []*configDesired
	for _, doc := range docs {
		k := configKindOf(doc.Kind)
		if !e.kindOn(k) {
			errs = append(errs, configError{Document: doc.Index, Kind: doc.Kind, Name: doc.Name,
				Message: fmt.Sprintf("the %s module is turned off for this account", k.Module)})
			continue
		}
		d := &configDesired{Doc: doc, Kind: k, Cur: e.lookup(k.Kind, doc.Name)}
		// Kinds that share a table share names: a Heartbeat cannot take an AlertRule's.
		for _, other := range configKinds {
			if other != k && configNamespace(other.Kind) == configNamespace(k.Kind) && e.lookup(other.Kind, doc.Name) != nil {
				errs = append(errs, configError{Document: doc.Index, Kind: doc.Kind, Name: doc.Name, Field: "metadata.name",
					Message: fmt.Sprintf("the name is used by the %s %q", other.Kind, doc.Name)})
				d = nil
				break
			}
		}
		if d == nil {
			continue
		}
		if e.desired[k.Kind] == nil {
			e.desired[k.Kind] = map[string]*configDesired{}
		}
		e.desired[k.Kind][doc.Name] = d
		desired = append(desired, d)
	}
	// Then validate each one with its kind's rules, in apply order (a probe
	// reads the prober of a module of the same document).
	sort.SliceStable(desired, func(i, j int) bool { return kindRank(desired[i].Kind) < kindRank(desired[j].Kind) })
	for _, d := range desired {
		spec := d.Kind.newSpec()
		if err := decodeSpec(d.Doc.Spec, spec); err != nil {
			errs = append(errs, configError{Document: d.Doc.Index, Kind: d.Doc.Kind, Name: d.Doc.Name, Field: "spec", Message: err.Error()})
			continue
		}
		d.Spec = spec
		if err := d.Kind.prepare(e, d); err != nil {
			msg, ok := userFacing(err)
			if !ok {
				msg = err.Error() // validation code returns plain errors
				var ce configError
				if errors.As(err, &ce) {
					msg = ce.Message
				}
			}
			errs = append(errs, configError{Document: d.Doc.Index, Kind: d.Doc.Kind, Name: d.Doc.Name, Field: "spec", Message: msg})
		}
	}
	if len(errs) > 0 {
		sort.SliceStable(errs, func(i, j int) bool { return errs[i].Document < errs[j].Document })
		return nil, errs, nil
	}
	res := &configPlanResult{Items: []configAction{}, Summary: map[string]int{"create": 0, "update": 0, "delete": 0, "unchanged": 0},
		desired: desired, delKind: map[*configItem]*configKind{}}
	for _, d := range desired {
		a := configAction{Document: d.Doc.Index, Kind: d.Kind.Kind, Name: d.Doc.Name}
		if d.Cur == nil {
			a.Action = "create"
		} else {
			a.ID = d.Cur.ID
			a.Changes = diffSpecs(d.Cur.Spec, d.Spec)
			for _, f := range d.SecretChanged {
				a.Changes = append(a.Changes, configChange{Path: f, From: "(secret)", To: "(new secret)"})
			}
			a.Action = "unchanged"
			if len(a.Changes) > 0 {
				a.Action = "update"
			}
		}
		res.Items = append(res.Items, a)
	}
	if req.Prune {
		pruned := map[string]bool{}
		for _, d := range desired {
			pruned[d.Kind.Kind] = true
		}
		for _, name := range req.Kinds {
			pruned[name] = true
		}
		for _, k := range configKinds {
			if !pruned[k.Kind] || !e.kindOn(k) {
				continue
			}
			for _, it := range e.items[k.Kind] {
				if e.desired[k.Kind][it.Name] != nil {
					continue
				}
				res.deletes = append(res.deletes, it)
				res.delKind[it] = k
				res.Items = append(res.Items, configAction{Kind: k.Kind, Name: it.Name, ID: it.ID, Action: "delete"})
			}
		}
	}
	for _, a := range res.Items {
		res.Summary[a.Action]++
	}
	// Changing a kind the REST API reserves to admins needs admin here too.
	if !store.RoleAtLeast(e.sess.Role, store.RoleAdmin) {
		for _, a := range res.Items {
			if k := configKindOf(a.Kind); k.Admin && a.Action != "unchanged" {
				errs = append(errs, configError{Document: a.Document, Kind: a.Kind, Name: a.Name,
					Message: "changing " + a.Kind + " resources needs the admin role (your role is " + e.sess.Role + ")"})
			}
		}
		if len(errs) > 0 {
			return nil, errs, nil
		}
	}
	return res, nil, nil
}

func kindRank(k *configKind) int {
	for i, x := range configKinds {
		if x == k {
			return i
		}
	}
	return len(configKinds)
}

// apply runs a plan in one transaction: creates and updates in kind order,
// then deletes in reverse. Resources that only gain their metadata.name are
// stamped silently. A dry run rolls everything back.
func (e *configEnv) apply(res *configPlanResult, dryRun bool, event audit.Event) (*configError, error) {
	tx, err := e.s.store.DB.Begin(e.ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(context.WithoutCancel(e.ctx)) }()
	fail := func(d configDoc, kind, name string, err error) (*configError, error) {
		if msg, ok := userFacing(err); ok {
			return &configError{Document: d.Index, Kind: kind, Name: name, Message: msg}, nil
		}
		return nil, err
	}
	actions := map[*configDesired]string{}
	for i, d := range res.desired {
		actions[d] = res.Items[i].Action
	}
	for _, d := range res.desired {
		switch actions[d] {
		case "create":
			id, err := d.Kind.create(e, tx, d)
			if err != nil {
				return fail(d.Doc, d.Kind.Kind, d.Doc.Name, err)
			}
			e.ids[d.Kind.Kind][d.Doc.Name] = id
			if err := stamp(e.ctx, tx, d.Kind.Table, e.sess.TenantID, id, d.Doc.Name); err != nil {
				return fail(d.Doc, d.Kind.Kind, d.Doc.Name, err)
			}
		case "update":
			if err := d.Kind.update(e, tx, d); err != nil {
				return fail(d.Doc, d.Kind.Kind, d.Doc.Name, err)
			}
			if err := stamp(e.ctx, tx, d.Kind.Table, e.sess.TenantID, d.Cur.ID, d.Doc.Name); err != nil {
				return fail(d.Doc, d.Kind.Kind, d.Doc.Name, err)
			}
		default:
			if !d.Cur.Stamped {
				if err := stamp(e.ctx, tx, d.Kind.Table, e.sess.TenantID, d.Cur.ID, d.Doc.Name); err != nil {
					return fail(d.Doc, d.Kind.Kind, d.Doc.Name, err)
				}
			}
		}
	}
	for i := len(res.deletes) - 1; i >= 0; i-- {
		// res.deletes is in kind order: reverse it so rules go before what they name.
		it := res.deletes[i]
		k := res.delKind[it]
		if err := k.remove(e, tx, it); err != nil {
			return fail(configDoc{}, k.Kind, it.Name, err)
		}
	}
	if dryRun {
		return nil, nil
	}
	if err := audit.Write(e.ctx, tx, event); err != nil {
		return nil, err
	}
	return nil, tx.Commit(e.ctx)
}

// readConfigRequest reads a plan or apply body (larger than other bodies:
// a whole account fits).
func readConfigRequest(r *http.Request) (configRequest, error) {
	var req configRequest
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, configMaxBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			return req, fmt.Errorf("the request is larger than %d MB", configMaxBody>>20)
		}
		return req, errors.New("invalid JSON body: send {\"format\": \"yaml\", \"document\": \"...\"}")
	}
	return req, nil
}

func writeConfigErrors(w http.ResponseWriter, errs []configError) {
	msg := errs[0].Error()
	if len(errs) > 1 {
		msg += fmt.Sprintf(" (and %d more)", len(errs)-1)
	}
	writeJSON(w, http.StatusBadRequest, map[string]any{"error": msg, "errors": errs})
}

// configPlan answers POST /api/config/plan.
func (s *Server) configPlan(w http.ResponseWriter, r *http.Request, sess Session) {
	req, err := readConfigRequest(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, errs, err := s.newConfigEnv(r.Context(), sess).plan(req)
	if err != nil {
		s.internalError(w, err)
		return
	}
	if len(errs) > 0 {
		writeConfigErrors(w, errs)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": res.Items, "summary": res.Summary})
}

// configApply answers POST /api/config/apply: the plan, applied (or rolled
// back with dry_run), and audited as config.apply.
func (s *Server) configApply(w http.ResponseWriter, r *http.Request, sess Session) {
	req, err := readConfigRequest(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	e := s.newConfigEnv(r.Context(), sess)
	res, errs, err := e.plan(req)
	if err != nil {
		s.internalError(w, err)
		return
	}
	if len(errs) > 0 {
		writeConfigErrors(w, errs)
		return
	}
	changed := res.Summary["create"] + res.Summary["update"] + res.Summary["delete"]
	kinds := map[string]int{}
	for _, a := range res.Items {
		if a.Action != "unchanged" {
			kinds[a.Kind]++
		}
	}
	event := s.auditEvent(r, sess, "config.apply", auditTarget{Type: "config", Label: fmt.Sprintf("%d changes", changed)},
		map[string]any{"create": res.Summary["create"], "update": res.Summary["update"], "delete": res.Summary["delete"],
			"unchanged": res.Summary["unchanged"], "prune": req.Prune, "kinds": kinds})
	ce, err := e.apply(res, req.DryRun, event)
	if err != nil {
		s.internalError(w, err)
		return
	}
	if ce != nil {
		writeConfigErrors(w, []configError{*ce})
		return
	}
	if !req.DryRun && changed > 0 {
		s.log.Info("config applied", "tenant", sess.TenantID, "create", res.Summary["create"], "update", res.Summary["update"], "delete", res.Summary["delete"])
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": res.Items, "summary": res.Summary, "applied": !req.DryRun, "dry_run": req.DryRun})
}

// configExport answers GET /api/config/export?format=yaml|json&kind=&name=:
// the account's configuration as a document that plans unchanged.
func (s *Server) configExport(w http.ResponseWriter, r *http.Request, sess Session) {
	q := r.URL.Query()
	format := strings.ToLower(q.Get("format"))
	switch format {
	case "", "yaml", "yml":
		format = "yaml"
	case "json":
	default:
		writeError(w, http.StatusBadRequest, "format must be yaml or json")
		return
	}
	e := s.newConfigEnv(r.Context(), sess)
	wantKinds := map[string]bool{}
	for _, name := range strings.Split(q.Get("kind"), ",") {
		if name = strings.TrimSpace(name); name == "" {
			continue
		}
		k := configKindOf(name)
		if k == nil {
			writeError(w, http.StatusBadRequest, fmt.Sprintf("unknown kind %q; one of %s", name, strings.Join(configKindNames(), ", ")))
			return
		}
		if !e.kindOn(k) {
			writeError(w, http.StatusNotFound, fmt.Sprintf("the %s module is turned off for this account", k.Module))
			return
		}
		wantKinds[name] = true
	}
	name := q.Get("name")
	id := q.Get("id")
	if (name != "" || id != "") && len(wantKinds) != 1 {
		writeError(w, http.StatusBadRequest, "name and id need exactly one kind")
		return
	}
	if err := e.load(); err != nil {
		s.internalError(w, err)
		return
	}
	list := e.export(wantKinds, name, id)
	single := name != "" || id != ""
	if single && len(list) == 0 {
		writeError(w, http.StatusNotFound, "no such resource")
		return
	}
	out, err := renderConfig(format, list, single)
	if err != nil {
		s.internalError(w, err)
		return
	}
	ctype := "application/yaml; charset=utf-8"
	if format == "json" {
		ctype = "application/json"
	}
	w.Header().Set("Content-Type", ctype)
	if q.Get("download") != "" {
		file := "nochaos-config." + format
		if single {
			file = list[0].Name + "." + format
		}
		w.Header().Set("Content-Disposition", `attachment; filename="`+file+`"`)
	}
	w.WriteHeader(http.StatusOK)
	// YAML or JSON text, never HTML: secureHeaders sends nosniff and a CSP
	// of default-src 'none' on every /api answer.
	_, _ = w.Write(out) //nolint:gosec // G705: not HTML (see above)
}

// export lists the loaded resources of the wanted kinds (all when empty),
// optionally one by name or id, in kind order and by name.
func (e *configEnv) export(want map[string]bool, name, id string) []configResource {
	var list []configResource
	for _, k := range configKinds {
		if !e.kindOn(k) || (len(want) > 0 && !want[k.Kind]) {
			continue
		}
		items := append([]*configItem(nil), e.items[k.Kind]...)
		sort.SliceStable(items, func(i, j int) bool { return items[i].Name < items[j].Name })
		for _, it := range items {
			if (name != "" && it.Name != name) || (id != "" && it.ID != id) {
				continue
			}
			list = append(list, configResource{Kind: k.Kind, Name: it.Name, Spec: it.Spec})
		}
	}
	return list
}

// configSchemaGet answers GET /api/config/schema: the kinds, whether their
// module is on, and the JSON Schema of each document.
func (s *Server) configSchemaGet(w http.ResponseWriter, r *http.Request, sess Session) {
	e := s.newConfigEnv(r.Context(), sess)
	kinds := []map[string]any{}
	for _, k := range configKinds {
		if want := r.URL.Query().Get("kind"); want != "" && want != k.Kind {
			continue
		}
		kinds = append(kinds, map[string]any{"kind": k.Kind, "module": string(k.Module), "enabled": e.kindOn(k), "admin": k.Admin,
			"schema": configSchema(k)})
	}
	writeJSON(w, http.StatusOK, map[string]any{"apiVersion": configAPIVersion, "kinds": kinds})
}
