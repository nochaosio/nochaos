package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"regexp"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/nochaosio/nochaos/apps/services/internal/alerts"
	"github.com/nochaosio/nochaos/apps/services/internal/features"
	"github.com/nochaosio/nochaos/apps/services/internal/notify"
	"github.com/nochaosio/nochaos/apps/services/internal/probes"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

// The kinds of configuration as code. Each maps a spec (the REST body of the
// resource minus server fields, with references by metadata.name instead of
// ids) to its table, reusing the resource's own validation and store.

// configKind is one kind of resource.
type configKind struct {
	Kind   string
	Module features.Module // "" = core
	// Admin: changing it needs the admin role (the REST routes do too).
	Admin bool
	// Table holds config_name (migration 045); "" = the name is the
	// resource's own name (probe modules).
	Table   string
	nameRe  *regexp.Regexp
	newSpec func() any
	// load returns the account's resources with canonical specs; Name is
	// the stored config_name ("" = derive one from Label).
	load func(e *configEnv) ([]*configItem, error)
	// prepare validates a desired spec and puts it in canonical form.
	prepare func(e *configEnv, d *configDesired) error
	create  func(e *configEnv, tx pgx.Tx, d *configDesired) (string, error)
	update  func(e *configEnv, tx pgx.Tx, d *configDesired) error
	remove  func(e *configEnv, tx pgx.Tx, it *configItem) error
}

func (k *configKind) validName(n string) bool {
	if k.nameRe != nil {
		return k.nameRe.MatchString(n)
	}
	return configName.MatchString(n)
}

func (k *configKind) namePattern() string {
	if k.nameRe != nil {
		return k.nameRe.String()
	}
	return configName.String()
}

// configItem is a stored resource.
type configItem struct {
	ID      string
	Name    string
	Label   string
	Stamped bool // config_name is stored
	Spec    any  // canonical, secrets as placeholders
	raw     any  // kind-specific: the unredacted module, the channel's URL
}

// configDesired is a resource of the document being planned.
type configDesired struct {
	Doc  configDoc
	Kind *configKind
	Spec any // canonical, after prepare
	Cur  *configItem
	// SecretChanged lists the secret fields the document changes (their
	// values never appear in a plan).
	SecretChanged []string
	write         any // what the store call needs beyond Spec
}

// configEnv is what a plan or an apply works with.
type configEnv struct {
	ctx  context.Context
	s    *Server
	sess Session
	set  features.Set
	// items: the stored resources by kind; desired: the document's by kind
	// and name; ids: name -> id by kind, stored and created.
	items   map[string][]*configItem
	desired map[string]map[string]*configDesired
	ids     map[string]map[string]string
	// loadKind replaces the database in unit tests (stored names come with the items).
	loadKind func(k *configKind) ([]*configItem, error)
	// probeLimits caches the plan probe limits (set by unit tests).
	probeLimits *probes.Limits
}

// limits are the plan's probe limits, read once per request.
func (e *configEnv) limits() (probes.Limits, error) {
	if e.probeLimits == nil {
		lim, err := e.s.probeStore().Limits(e.ctx, e.sess.TenantID)
		if err != nil {
			return lim, err
		}
		e.probeLimits = &lim
	}
	return *e.probeLimits, nil
}

func (e *configEnv) lookup(kind, name string) *configItem {
	for _, it := range e.items[kind] {
		if it.Name == name {
			return it
		}
	}
	return nil
}

// refExists: name is a resource of kind, stored or in the document.
func (e *configEnv) refExists(kind, name string) bool {
	if e.desired[kind][name] != nil {
		return true
	}
	return e.lookup(kind, name) != nil
}

func (e *configEnv) refID(kind, name string) (string, error) {
	if id := e.ids[kind][name]; id != "" {
		return id, nil
	}
	return "", fmt.Errorf("%s %q does not exist", kind, name)
}

// nameOf is the metadata.name of a stored resource by id (the id itself when
// it is gone, so the export still says what the rule pointed at).
func (e *configEnv) nameOf(kind, id string) string {
	for _, it := range e.items[kind] {
		if it.ID == id {
			return it.Name
		}
	}
	return id
}

// configUserError is an error the person can fix (HTTP 400), as opposed to
// an internal one.
type configUserError struct{ msg string }

func (e configUserError) Error() string { return e.msg }

func userErr(format string, a ...any) error { return configUserError{fmt.Sprintf(format, a...)} }

// userFacing tells whether err is the person's to fix, and says it.
func userFacing(err error) (string, bool) {
	var ue configUserError
	var av alerts.ValidationError
	var pv probes.ValidationError
	var sv sloValidationError
	switch {
	case errors.As(err, &ue):
		return ue.msg, true
	case errors.As(err, &av):
		return av.Msg, true
	case errors.As(err, &pv):
		return pv.Msg, true
	case errors.As(err, &sv):
		return sv.msg, true
	case errors.Is(err, alerts.ErrLimit), errors.Is(err, alerts.ErrUnknownEnv), errors.Is(err, errSLOLimit),
		errors.Is(err, notify.ErrDuplicate), errors.Is(err, notify.ErrTooMany), errors.Is(err, notify.ErrNoKey),
		errors.Is(err, notify.ErrNoMailer):
		return err.Error(), true
	case errors.Is(err, alerts.ErrNotFound), errors.Is(err, probes.ErrNotFound), errors.Is(err, notify.ErrNotFound):
		return "the resource was changed or deleted while applying: plan again", true
	case uniqueTitle(err):
		return "the title or name is already used by another resource of this kind", true
	}
	return "", false
}

// stampedNames reads the config_name of every resource of table.
func (e *configEnv) stampedNames(table string) (map[string]string, error) {
	out := map[string]string{}
	if table == "" {
		return out, nil
	}
	rows, err := e.s.store.DB.Query(e.ctx, `SELECT id::text, config_name FROM `+table+` WHERE tenant_id=$1 AND config_name IS NOT NULL`, e.sess.TenantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, name string
		if err := rows.Scan(&id, &name); err != nil {
			return nil, err
		}
		out[id] = name
	}
	return out, rows.Err()
}

// stamp stores a resource's metadata.name.
func stamp(ctx context.Context, tx pgx.Tx, table, tenant, id, name string) error {
	if table == "" {
		return nil
	}
	_, err := tx.Exec(ctx, `UPDATE `+table+` SET config_name=$3 WHERE tenant_id=$1 AND id::text=$2 AND config_name IS DISTINCT FROM $3`, tenant, id, name)
	return err
}

// ---- secrets ------------------------------------------------------------------

// secretRef matches a placeholder that stands for a stored secret.
var secretRef = regexp.MustCompile(`\$\{secret:[^}]*\}`)

func secretPlaceholder(kind, name string) string { return "${secret:" + kind + "/" + name + "}" }

func isPlaceholder(s string) bool {
	loc := secretRef.FindStringIndex(s)
	return loc != nil && loc[0] == 0 && loc[1] == len(s)
}

// ---- Dashboard ----------------------------------------------------------------

type dashboardSpec struct {
	Title       string     `json:"title"`
	Description string     `json:"description,omitempty"`
	Tags        []string   `json:"tags,omitempty"`
	Panels      []Panel    `json:"panels"`
	Variables   []Variable `json:"variables,omitempty"`
	// The grid's sections and opening defaults (dashboards_layout.go).
	Rows     []DashboardRow     `json:"rows,omitempty"`
	Settings *DashboardSettings `json:"settings,omitempty"`
}

// canonical drops what JSON would show as empty lists.
func (sp *dashboardSpec) canonical() {
	if len(sp.Tags) == 0 {
		sp.Tags = nil
	}
	if len(sp.Variables) == 0 {
		sp.Variables = nil
	}
	if len(sp.Rows) == 0 {
		sp.Rows = nil
	}
	if sp.Panels == nil {
		sp.Panels = []Panel{}
	}
}

// defaultIDs gives panels (or cells) without an id a stable one, so a file
// that leaves ids out plans unchanged on every run.
func defaultIDs(n int, get func(int) string, set func(int, string), prefix string) {
	used := map[string]bool{}
	for i := 0; i < n; i++ {
		used[get(i)] = true
	}
	next := 1
	for i := 0; i < n; i++ {
		if get(i) != "" {
			continue
		}
		for used[fmt.Sprintf("%s%d", prefix, next)] {
			next++
		}
		id := fmt.Sprintf("%s%d", prefix, next)
		used[id] = true
		set(i, id)
	}
}

var dashboardKind = &configKind{
	Kind: "Dashboard", Table: "dashboards",
	newSpec: func() any { return &dashboardSpec{} },
	load: func(e *configEnv) ([]*configItem, error) {
		rows, err := e.s.store.DB.Query(e.ctx, `SELECT id, title, description, tags, panels, variables, layout, coalesce(config_name, '') FROM dashboards WHERE tenant_id = $1 ORDER BY lower(title), id`, e.sess.TenantID)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		var out []*configItem
		for rows.Next() {
			var it configItem
			var sp dashboardSpec
			var panels, vars, layout []byte
			if err := rows.Scan(&it.ID, &sp.Title, &sp.Description, &sp.Tags, &panels, &vars, &layout, &it.Name); err != nil {
				return nil, err
			}
			// decode packs boards saved before the grid, like the REST API.
			var db Dashboard
			_ = db.decode(panels, vars, layout)
			sp.Panels, sp.Rows, sp.Settings = db.Panels, db.Rows, db.Settings
			if e.set.On(features.Templates) {
				sp.Variables = db.Variables
			}
			sp.canonical()
			it.Label, it.Spec, it.Stamped = sp.Title, &sp, it.Name != ""
			out = append(out, &it)
		}
		return out, rows.Err()
	},
	prepare: func(e *configEnv, d *configDesired) error {
		sp := d.Spec.(*dashboardSpec)
		defaultIDs(len(sp.Panels), func(i int) string { return sp.Panels[i].ID }, func(i int, id string) { sp.Panels[i].ID = id }, "p")
		db := Dashboard{Title: sp.Title, Description: sp.Description, Tags: sp.Tags, Panels: sp.Panels, Variables: sp.Variables, Rows: sp.Rows, Settings: sp.Settings}
		if err := db.validate(e.set); err != nil {
			return err
		}
		*sp = dashboardSpec{Title: db.Title, Description: db.Description, Tags: db.Tags, Panels: db.Panels, Variables: db.Variables, Rows: db.Rows, Settings: db.Settings}
		sp.canonical()
		return nil
	},
	create: func(e *configEnv, tx pgx.Tx, d *configDesired) (string, error) {
		sp := d.Spec.(*dashboardSpec)
		panels, _ := json.Marshal(sp.Panels)
		vars, _ := json.Marshal(orEmpty(sp.Variables))
		layout := (&Dashboard{Rows: sp.Rows, Settings: sp.Settings}).layoutJSON()
		id := randomHex(8)
		tag, err := tx.Exec(e.ctx, `INSERT INTO dashboards (id, tenant_id, title, description, tags, panels, variables, layout, created_by, updated_by)
			SELECT $1, $2, $3, $4, $5, $6, $9, $10, $7, $7 WHERE (SELECT count(*) FROM dashboards WHERE tenant_id = $2) < $8`,
			id, e.sess.TenantID, sp.Title, sp.Description, orEmpty(sp.Tags), panels, e.sess.Username, maxDashboards, vars, layout)
		if err == nil && tag.RowsAffected() == 0 {
			err = userErr("at most %d dashboards per account", maxDashboards)
		}
		return id, err
	},
	update: func(e *configEnv, tx pgx.Tx, d *configDesired) error {
		sp := d.Spec.(*dashboardSpec)
		panels, _ := json.Marshal(sp.Panels)
		vars, _ := json.Marshal(orEmpty(sp.Variables))
		layout := (&Dashboard{Rows: sp.Rows, Settings: sp.Settings}).layoutJSON()
		// Like a save in the portal (updateDashboard): the replaced content
		// goes to the version history and the version moves on.
		if _, err := tx.Exec(e.ctx, `INSERT INTO dashboard_versions (dashboard_id, tenant_id, version, title, description, tags, panels, variables, layout, created_by, created_at)
			SELECT id, tenant_id, version, title, description, tags, panels, variables, layout, updated_by, updated_at
			FROM dashboards WHERE tenant_id = $1 AND id = $2
			ON CONFLICT (dashboard_id, version) DO NOTHING`, e.sess.TenantID, d.Cur.ID); err != nil {
			return err
		}
		// Without the templates module the stored variables stay (dashboardUpdate).
		_, err := tx.Exec(e.ctx, `UPDATE dashboards SET title = $3, description = $4, tags = $5, panels = $6,
			variables = CASE WHEN $7 THEN $8::jsonb ELSE variables END, layout = $9, version = version + 1,
			updated_by = $10, updated_at = now()
			WHERE tenant_id = $1 AND id = $2`, e.sess.TenantID, d.Cur.ID, sp.Title, sp.Description, orEmpty(sp.Tags), panels, e.set.On(features.Templates), vars, layout, e.sess.Username)
		if err != nil {
			return err
		}
		_, err = tx.Exec(e.ctx, `DELETE FROM dashboard_versions WHERE dashboard_id = $1 AND version <= (SELECT version FROM dashboards WHERE id = $1) - 1 - $2`, d.Cur.ID, maxVersions)
		return err
	},
	remove: func(e *configEnv, tx pgx.Tx, it *configItem) error {
		_, err := tx.Exec(e.ctx, `DELETE FROM dashboards WHERE tenant_id = $1 AND id = $2`, e.sess.TenantID, it.ID)
		return err
	},
}

// orEmpty stores a nil list as an empty one.
func orEmpty[T any](v []T) []T {
	if v == nil {
		return []T{}
	}
	return v
}

// ---- Notebook -----------------------------------------------------------------

type notebookSpec struct {
	Title string `json:"title"`
	Range string `json:"range"`
	Cells []Cell `json:"cells"`
}

var notebookKind = &configKind{
	Kind: "Notebook", Module: features.Notebooks, Table: "notebooks",
	newSpec: func() any { return &notebookSpec{} },
	load: func(e *configEnv) ([]*configItem, error) {
		rows, err := e.s.store.DB.Query(e.ctx, `SELECT id, title, cells, time_range, coalesce(config_name, '') FROM notebooks WHERE tenant_id = $1 ORDER BY lower(title), id`, e.sess.TenantID)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		var out []*configItem
		for rows.Next() {
			var it configItem
			var sp notebookSpec
			var cells []byte
			if err := rows.Scan(&it.ID, &sp.Title, &cells, &sp.Range, &it.Name); err != nil {
				return nil, err
			}
			_ = json.Unmarshal(cells, &sp.Cells)
			sp.Cells = orEmpty(sp.Cells)
			it.Label, it.Spec, it.Stamped = sp.Title, &sp, it.Name != ""
			out = append(out, &it)
		}
		return out, rows.Err()
	},
	prepare: func(e *configEnv, d *configDesired) error {
		sp := d.Spec.(*notebookSpec)
		defaultIDs(len(sp.Cells), func(i int) string { return sp.Cells[i].ID }, func(i int, id string) { sp.Cells[i].ID = id }, "c")
		n := Notebook{Title: sp.Title, Range: sp.Range, Cells: sp.Cells}
		if err := n.validate(e.set); err != nil {
			return err
		}
		*sp = notebookSpec{Title: n.Title, Range: n.Range, Cells: n.Cells}
		return nil
	},
	create: func(e *configEnv, tx pgx.Tx, d *configDesired) (string, error) {
		sp := d.Spec.(*notebookSpec)
		cells, _ := json.Marshal(sp.Cells)
		id := randomHex(8)
		tag, err := tx.Exec(e.ctx, `INSERT INTO notebooks (id, tenant_id, title, cells, time_range, created_by)
			SELECT $1, $2, $3, $4, $5, $6 WHERE (SELECT count(*) FROM notebooks WHERE tenant_id = $2) < $7`,
			id, e.sess.TenantID, sp.Title, cells, sp.Range, e.sess.Username, maxNotebooks)
		if err == nil && tag.RowsAffected() == 0 {
			err = userErr("at most %d notebooks per account", maxNotebooks)
		}
		return id, err
	},
	update: func(e *configEnv, tx pgx.Tx, d *configDesired) error {
		sp := d.Spec.(*notebookSpec)
		cells, _ := json.Marshal(sp.Cells)
		_, err := tx.Exec(e.ctx, `UPDATE notebooks SET title = $3, cells = $4, time_range = $5, updated_at = now() WHERE tenant_id = $1 AND id = $2`,
			e.sess.TenantID, d.Cur.ID, sp.Title, cells, sp.Range)
		return err
	},
	remove: func(e *configEnv, tx pgx.Tx, it *configItem) error {
		_, err := tx.Exec(e.ctx, `DELETE FROM notebooks WHERE tenant_id = $1 AND id = $2`, e.sess.TenantID, it.ID)
		return err
	},
}

// ---- SLO ------------------------------------------------------------------------

type sloSpec struct {
	Name               string  `json:"name"`
	Description        string  `json:"description,omitempty"`
	Environment        string  `json:"environment"`
	Service            string  `json:"service"`
	Operation          string  `json:"operation"`
	SLI                string  `json:"sli"`
	LatencyThresholdMS float64 `json:"latency_threshold_ms,omitempty"`
	Objective          float64 `json:"objective"`
	WindowDays         int     `json:"window_days"`
}

func sloSpecOf(d SLO) *sloSpec {
	return &sloSpec{Name: d.Name, Description: d.Description, Environment: d.Environment, Service: d.Service, Operation: d.Operation,
		SLI: d.SLI, LatencyThresholdMS: d.LatencyThresholdMS, Objective: d.Objective, WindowDays: d.WindowDays}
}

func checkEnvTx(e *configEnv, tx pgx.Tx, env string) error {
	var ok bool
	if err := tx.QueryRow(e.ctx, `SELECT EXISTS (SELECT 1 FROM environments WHERE tenant_id = $1 AND name = $2)`, e.sess.TenantID, env).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return userErr("unknown environment %s", env)
	}
	return nil
}

var sloKind = &configKind{
	Kind: "SLO", Module: features.SLO, Table: "slos",
	newSpec: func() any { return &sloSpec{} },
	load: func(e *configEnv) ([]*configItem, error) {
		rows, err := e.s.store.DB.Query(e.ctx, `SELECT id, name, description, environment, service, operation, sli, latency_threshold_ms,
			objective, window_days, coalesce(config_name, '') FROM slos WHERE tenant_id = $1 ORDER BY name, id`, e.sess.TenantID)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		var out []*configItem
		for rows.Next() {
			var it configItem
			var d SLO
			if err := rows.Scan(&it.ID, &d.Name, &d.Description, &d.Environment, &d.Service, &d.Operation, &d.SLI, &d.LatencyThresholdMS,
				&d.Objective, &d.WindowDays, &it.Name); err != nil {
				return nil, err
			}
			it.Label, it.Spec, it.Stamped = d.Name, sloSpecOf(d), it.Name != ""
			out = append(out, &it)
		}
		return out, rows.Err()
	},
	prepare: func(_ *configEnv, d *configDesired) error {
		sp := d.Spec.(*sloSpec)
		def, err := sloDefinition(sloBody{Name: sp.Name, Description: sp.Description, Environment: sp.Environment, Service: sp.Service,
			Operation: sp.Operation, SLI: sp.SLI, LatencyThresholdMS: sp.LatencyThresholdMS, Objective: sp.Objective, WindowDays: sp.WindowDays}, false)
		if err != nil {
			return err
		}
		*sp = *sloSpecOf(def)
		return nil
	},
	create: func(e *configEnv, tx pgx.Tx, d *configDesired) (string, error) {
		sp := d.Spec.(*sloSpec)
		if err := checkEnvTx(e, tx, sp.Environment); err != nil {
			return "", err
		}
		id := randomHex(8)
		tag, err := tx.Exec(e.ctx, `INSERT INTO slos (id, tenant_id, name, description, environment, service, operation, sli, latency_threshold_ms, objective, window_days, created_by)
			SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12 WHERE (SELECT count(*) FROM slos WHERE tenant_id = $2) < $13`,
			id, e.sess.TenantID, sp.Name, sp.Description, sp.Environment, sp.Service, sp.Operation, sp.SLI, sp.LatencyThresholdMS, sp.Objective, sp.WindowDays,
			e.sess.Username, maxSLOsPerTenant)
		if err == nil && tag.RowsAffected() == 0 {
			err = errSLOLimit
		}
		return id, err
	},
	update: func(e *configEnv, tx pgx.Tx, d *configDesired) error {
		sp := d.Spec.(*sloSpec)
		if err := checkEnvTx(e, tx, sp.Environment); err != nil {
			return err
		}
		_, err := tx.Exec(e.ctx, `UPDATE slos SET name = $3, description = $4, environment = $5, service = $6, operation = $7, sli = $8,
			latency_threshold_ms = $9, objective = $10, window_days = $11, version = version + 1, updated_at = now()
			WHERE tenant_id = $1 AND id = $2`,
			e.sess.TenantID, d.Cur.ID, sp.Name, sp.Description, sp.Environment, sp.Service, sp.Operation, sp.SLI, sp.LatencyThresholdMS, sp.Objective, sp.WindowDays)
		return err
	},
	remove: func(e *configEnv, tx pgx.Tx, it *configItem) error {
		_, err := tx.Exec(e.ctx, `DELETE FROM slos WHERE tenant_id = $1 AND id = $2`, e.sess.TenantID, it.ID)
		return err
	},
}

// ---- NotificationChannel --------------------------------------------------------

type channelSpec struct {
	Kind        notify.Kind `json:"kind"` // slack | discord | webhook | email
	Name        string      `json:"name"`
	URL         string      `json:"url"` // ${secret:...} keeps the stored one
	MinSeverity string      `json:"min_severity"`
	Environment string      `json:"environment,omitempty"`
	Enabled     bool        `json:"enabled"`
}

var channelKind = &configKind{
	Kind: "NotificationChannel", Module: features.Alerts, Admin: true, Table: "notification_channels",
	newSpec: func() any { return &channelSpec{Enabled: true} },
	load: func(e *configEnv) ([]*configItem, error) {
		st := e.s.notifyStore()
		list, err := st.List(e.ctx, e.sess.TenantID)
		if err != nil {
			return nil, err
		}
		var out []*configItem
		for _, c := range list {
			it := &configItem{ID: c.ID, Label: c.Name,
				Spec: &channelSpec{Kind: c.Kind, Name: c.Name, MinSeverity: c.MinSeverity, Environment: c.Environment, Enabled: c.Enabled}}
			// The URL is compared, never shown: a document that carries the
			// same URL plans unchanged.
			if e.s.cfg.NotifyCipher != nil {
				if _, u, err := st.Webhook(e.ctx, e.sess.TenantID, c.ID); err == nil {
					it.raw = u
				}
			}
			out = append(out, it)
		}
		return out, nil
	},
	prepare: func(e *configEnv, d *configDesired) error {
		sp := d.Spec.(*channelSpec)
		url := strings.TrimSpace(sp.URL)
		placeholder := url == "" || isPlaceholder(url)
		if d.Cur == nil && placeholder {
			return userErr("url is a ${secret:...} placeholder: a new channel needs the real URL or address (substitute it before applying, for example with envsubst)")
		}
		in := channelInput{Kind: sp.Kind, Name: sp.Name, MinSeverity: sp.MinSeverity, Environment: sp.Environment, Enabled: &sp.Enabled}
		if !placeholder {
			in.URL = url
		}
		if d.Cur != nil {
			if cur := d.Cur.Spec.(*channelSpec); cur.Kind != sp.Kind {
				return userErr("kind cannot change (%s to %s): give the channel another metadata.name to replace it", cur.Kind, sp.Kind)
			}
		}
		c, webhook, err := in.validate(d.Cur == nil)
		if err != nil {
			return userErr("%s", err.Error())
		}
		if d.Cur != nil && webhook != "" {
			if stored, _ := d.Cur.raw.(string); stored == webhook {
				webhook = "" // the same URL: nothing to change
			} else {
				d.SecretChanged = append(d.SecretChanged, "url")
			}
		}
		if c.Kind == notify.Email && notify.Mailer == nil && d.Cur == nil {
			return userErr("%s", notify.ErrNoMailer.Error())
		}
		*sp = channelSpec{Kind: c.Kind, Name: c.Name, URL: secretPlaceholder("NotificationChannel", d.Doc.Name), MinSeverity: c.MinSeverity,
			Environment: c.Environment, Enabled: c.Enabled}
		d.write = webhook
		return nil
	},
	create: func(e *configEnv, tx pgx.Tx, d *configDesired) (string, error) {
		sp := d.Spec.(*channelSpec)
		c := notify.Channel{Kind: sp.Kind, Name: sp.Name, MinSeverity: sp.MinSeverity, Environment: sp.Environment, Enabled: sp.Enabled}
		err := e.s.notifyStore().CreateTx(e.ctx, tx, e.sess.TenantID, &c, d.write.(string))
		return c.ID, err
	},
	update: func(e *configEnv, tx pgx.Tx, d *configDesired) error {
		sp := d.Spec.(*channelSpec)
		c := notify.Channel{ID: d.Cur.ID, Kind: sp.Kind, Name: sp.Name, MinSeverity: sp.MinSeverity, Environment: sp.Environment, Enabled: sp.Enabled}
		return e.s.notifyStore().UpdateIn(e.ctx, tx, e.sess.TenantID, &c, d.write.(string))
	},
	remove: func(e *configEnv, tx pgx.Tx, it *configItem) error {
		return notify.DeleteTx(e.ctx, tx, e.sess.TenantID, it.ID)
	},
}

// The current spec of a channel shows its URL as a placeholder too; it is
// set once names are known (loadConfig).
func (e *configEnv) fillChannelPlaceholders() {
	for _, it := range e.items[channelKind.Kind] {
		it.Spec.(*channelSpec).URL = secretPlaceholder("NotificationChannel", it.Name)
	}
}

// ---- ProbeModule ----------------------------------------------------------------

type probeModuleSpec struct {
	Description string        `json:"description,omitempty"`
	Prober      probes.Prober `json:"prober"`
	Config      probes.Config `json:"config"`
}

// moduleSpecOf is the canonical spec of a module: secrets as placeholders.
func moduleSpecOf(m probes.Module) *probeModuleSpec {
	r := m.Redacted()
	cfg, _ := json.Marshal(r.Config)
	ph, _ := json.Marshal(secretPlaceholder("ProbeModule", m.Name))
	cfg = []byte(strings.ReplaceAll(string(cfg), probes.Secret, strings.Trim(string(ph), `"`)))
	sp := &probeModuleSpec{Description: r.Description, Prober: r.Prober}
	_ = json.Unmarshal(cfg, &sp.Config)
	return sp
}

// canonicalModule is a stored module with its defaults filled in, as its
// own validation does (a copy: the stored one stays the reference for
// secrets).
func canonicalModule(m probes.Module) probes.Module {
	c := m
	raw, _ := json.Marshal(m.Config)
	c.Config = probes.Config{}
	_ = json.Unmarshal(raw, &c.Config)
	if c.Validate() != nil {
		return m
	}
	return c
}

var probeModuleKind = &configKind{
	Kind: "ProbeModule", Module: features.Synthetics,
	nameRe:  regexp.MustCompile(`^[a-z][a-z0-9_-]{1,62}$`),
	newSpec: func() any { return &probeModuleSpec{} },
	load: func(e *configEnv) ([]*configItem, error) {
		mods, err := e.s.probeStore().Modules(e.ctx, e.sess.TenantID)
		if err != nil {
			return nil, err
		}
		var out []*configItem
		for _, m := range mods {
			if m.Builtin || m.ID == "" {
				continue
			}
			out = append(out, &configItem{ID: m.ID, Name: m.Name, Label: m.Name, Stamped: true, Spec: moduleSpecOf(canonicalModule(m)), raw: m})
		}
		return out, nil
	},
	prepare: func(_ *configEnv, d *configDesired) error {
		sp := d.Spec.(*probeModuleSpec)
		cfg, _ := json.Marshal(sp.Config)
		cfg = secretRef.ReplaceAll(cfg, []byte(probes.Secret))
		m := probes.Module{Name: d.Doc.Name, Description: sp.Description, Prober: sp.Prober}
		if err := json.Unmarshal(cfg, &m.Config); err != nil {
			return userErr("config: %v", err)
		}
		var prev probes.Module
		if d.Cur != nil {
			prev = d.Cur.raw.(probes.Module)
			m.KeepSecrets(prev)
		}
		if b, _ := json.Marshal(m.Config); strings.Contains(string(b), probes.Secret) {
			return userErr("config has a ${secret:...} placeholder with no stored value: put the real secret in the document before applying")
		}
		if err := m.Validate(); err != nil {
			return err
		}
		canon := moduleSpecOf(m)
		if d.Cur != nil {
			a, _ := json.Marshal(m.Config)
			b, _ := json.Marshal(canonicalModule(prev).Config)
			if string(a) != string(b) && reflect.DeepEqual(generic(canon), generic(d.Cur.Spec)) {
				d.SecretChanged = append(d.SecretChanged, "config")
			}
			m.ID = prev.ID
		}
		*sp = *canon
		d.write = m
		return nil
	},
	create: func(e *configEnv, tx pgx.Tx, d *configDesired) (string, error) {
		m := d.write.(probes.Module)
		err := probes.CreateModuleTx(e.ctx, tx, e.sess.TenantID, &m)
		return m.ID, err
	},
	update: func(e *configEnv, tx pgx.Tx, d *configDesired) error {
		m := d.write.(probes.Module)
		return probes.UpdateModuleTx(e.ctx, tx, e.sess.TenantID, &m)
	},
	remove: func(e *configEnv, tx pgx.Tx, it *configItem) error {
		return probes.DeleteModuleTx(e.ctx, tx, e.sess.TenantID, it.ID)
	},
}

// ---- Probe ----------------------------------------------------------------------

type probeSpec struct {
	Name        string            `json:"name"`
	Target      string            `json:"target"`
	Module      string            `json:"module"` // built-in or ProbeModule name
	IntervalS   int               `json:"interval_s"`
	TimeoutS    int               `json:"timeout_s"`
	Environment string            `json:"environment,omitempty"`
	Labels      map[string]string `json:"labels,omitempty"`
	Enabled     bool              `json:"enabled"`
}

func (sp *probeSpec) probe(tenant string) probes.Probe {
	return probes.Probe{TenantID: tenant, Name: sp.Name, Target: sp.Target, Module: sp.Module, IntervalS: sp.IntervalS, TimeoutS: sp.TimeoutS,
		Environment: sp.Environment, Labels: sp.Labels, Enabled: sp.Enabled}
}

var probeKind = &configKind{
	Kind: "Probe", Module: features.Synthetics, Table: "probes",
	newSpec: func() any { return &probeSpec{Enabled: true} },
	load: func(e *configEnv) ([]*configItem, error) {
		list, err := e.s.probeStore().List(e.ctx, e.sess.TenantID)
		if err != nil {
			return nil, err
		}
		var out []*configItem
		for _, p := range list {
			sp := &probeSpec{Name: p.Name, Target: p.Target, Module: p.Module, IntervalS: p.IntervalS, TimeoutS: p.TimeoutS,
				Environment: p.Environment, Labels: p.Labels, Enabled: p.Enabled}
			if len(sp.Labels) == 0 {
				sp.Labels = nil
			}
			out = append(out, &configItem{ID: p.ID, Label: p.Name, Spec: sp})
		}
		return out, nil
	},
	prepare: func(e *configEnv, d *configDesired) error {
		sp := d.Spec.(*probeSpec)
		var prober probes.Prober
		if m, ok := probes.Builtin(sp.Module); ok {
			prober = m.Prober
		} else if dm := e.desired[probeModuleKind.Kind][sp.Module]; dm != nil {
			prober = dm.Spec.(*probeModuleSpec).Prober
		} else if it := e.lookup(probeModuleKind.Kind, sp.Module); it != nil {
			prober = it.Spec.(*probeModuleSpec).Prober
		} else {
			return userErr("module %q does not exist (a built-in module or a ProbeModule)", sp.Module)
		}
		lim, err := e.limits()
		if err != nil {
			return err
		}
		p := sp.probe(e.sess.TenantID)
		if err := p.Validate(prober, lim); err != nil {
			return err
		}
		// A module's stored secrets go only to targets an admin chose
		// (credentialsDenied in probes.go): a member may keep an existing
		// probe as it is, not aim one at a new target.
		if it := e.lookup(probeModuleKind.Kind, sp.Module); it != nil && !store.RoleAtLeast(e.sess.Role, store.RoleAdmin) {
			if m, ok := it.raw.(probes.Module); ok && m.HasCredentials() {
				var cur *probeSpec
				if d.Cur != nil {
					cur, _ = d.Cur.Spec.(*probeSpec)
				}
				if cur == nil || cur.Target != p.Target || cur.Module != p.Module {
					return userErr(msgModuleTargetsAdminOnly, sp.Module)
				}
			}
		}
		*sp = probeSpec{Name: p.Name, Target: p.Target, Module: p.Module, IntervalS: p.IntervalS, TimeoutS: p.TimeoutS,
			Environment: p.Environment, Labels: p.Labels, Enabled: p.Enabled}
		if len(sp.Labels) == 0 {
			sp.Labels = nil
		}
		return nil
	},
	create: func(e *configEnv, tx pgx.Tx, d *configDesired) (string, error) {
		p := d.Spec.(*probeSpec).probe(e.sess.TenantID)
		err := probes.CreateTx(e.ctx, tx, e.s.cfg.Limits, &p)
		return p.ID, err
	},
	update: func(e *configEnv, tx pgx.Tx, d *configDesired) error {
		p := d.Spec.(*probeSpec).probe(e.sess.TenantID)
		p.ID = d.Cur.ID
		return probes.UpdateTx(e.ctx, tx, e.s.cfg.Limits, &p)
	},
	remove: func(e *configEnv, tx pgx.Tx, it *configItem) error {
		return probes.DeleteIn(e.ctx, tx, e.sess.TenantID, it.ID)
	},
}

// ---- AlertRule and Heartbeat ----------------------------------------------------

// alertRuleSpec is a rule. config.probe and config.slo name a Probe and an
// SLO by metadata.name, channels name NotificationChannels; an empty list
// notifies every channel.
type alertRuleSpec struct {
	Name           string        `json:"name"`
	Kind           alerts.Kind   `json:"kind"`
	Config         alerts.Config `json:"config"`
	Op             string        `json:"op,omitempty"`
	Threshold      float64       `json:"threshold"`
	WindowS        int           `json:"window_s"`
	ForS           int           `json:"for_s,omitempty"`
	Severity       string        `json:"severity"`
	Environment    string        `json:"environment,omitempty"`
	Enabled        bool          `json:"enabled"`
	NotifyOn       []string      `json:"notify_on,omitempty"`
	RenotifyEveryS int           `json:"renotify_every_s,omitempty"`
	Channels       []string      `json:"channels,omitempty"`
}

// heartbeatSpec is a rule of kind heartbeat: jobs ping its URL (the token
// is a credential and is never exported) and it fires after window_s of
// silence plus for_s of grace.
type heartbeatSpec struct {
	Name           string   `json:"name"`
	Slug           string   `json:"slug"`
	WindowS        int      `json:"window_s"`
	ForS           int      `json:"for_s,omitempty"`
	Severity       string   `json:"severity"`
	Environment    string   `json:"environment,omitempty"`
	Enabled        bool     `json:"enabled"`
	NotifyOn       []string `json:"notify_on,omitempty"`
	RenotifyEveryS int      `json:"renotify_every_s,omitempty"`
	Channels       []string `json:"channels,omitempty"`
}

func (h *heartbeatSpec) rule() *alertRuleSpec {
	return &alertRuleSpec{Name: h.Name, Kind: alerts.KindHeartbeat, Config: alerts.Config{Heartbeat: h.Slug}, WindowS: h.WindowS, ForS: h.ForS,
		Severity: h.Severity, Environment: h.Environment, Enabled: h.Enabled, NotifyOn: h.NotifyOn, RenotifyEveryS: h.RenotifyEveryS, Channels: h.Channels}
}

func heartbeatOf(r *alertRuleSpec) *heartbeatSpec {
	return &heartbeatSpec{Name: r.Name, Slug: r.Config.Heartbeat, WindowS: r.WindowS, ForS: r.ForS, Severity: r.Severity, Environment: r.Environment,
		Enabled: r.Enabled, NotifyOn: r.NotifyOn, RenotifyEveryS: r.RenotifyEveryS, Channels: r.Channels}
}

// Placeholders that pass the rule's id checks while names are resolved.
const (
	refProbeID = "00000000-0000-4000-8000-000000000000"
	refSLOID   = "0000000000000000"
)

// sameStrings: a and b hold the same items in the same order.
func sameStrings(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// ruleSpecOf is the canonical spec of a stored rule.
func ruleSpecOf(e *configEnv, v alerts.View) *alertRuleSpec {
	sp := &alertRuleSpec{Name: v.Name, Kind: v.Kind, Config: v.Config, Op: v.Op, Threshold: v.Threshold, WindowS: v.WindowS, ForS: v.ForS,
		Severity: v.Severity, Environment: v.Environment, Enabled: v.Enabled, NotifyOn: v.NotifyOn, RenotifyEveryS: v.RenotifyEveryS}
	if sameStrings(sp.NotifyOn, alerts.DefaultNotifyOn(sp.Kind)) {
		sp.NotifyOn = nil
	}
	for _, id := range v.ChannelIDs {
		sp.Channels = append(sp.Channels, e.nameOf(channelKind.Kind, id))
	}
	if sp.Config.Probe != "" {
		sp.Config.Probe = e.nameOf(probeKind.Kind, sp.Config.Probe)
	}
	if sp.Config.SLO != "" {
		sp.Config.SLO = e.nameOf(sloKind.Kind, sp.Config.SLO)
	}
	return sp
}

// prepareRule validates a rule spec with the rule's own validation, its
// references checked by name.
func prepareRule(e *configEnv, sp *alertRuleSpec) error {
	r := alerts.Rule{Name: sp.Name, Kind: sp.Kind, Config: sp.Config, Op: sp.Op, Threshold: sp.Threshold, WindowS: sp.WindowS, ForS: sp.ForS,
		Severity: sp.Severity, Environment: sp.Environment, Enabled: sp.Enabled, NotifyOn: sp.NotifyOn, RenotifyEveryS: sp.RenotifyEveryS}
	probeName, sloName := sp.Config.Probe, sp.Config.SLO
	if r.Kind == alerts.KindProbe {
		if !e.refExists(probeKind.Kind, probeName) {
			return userErr("config.probe: Probe %q is not in the document nor in the account", probeName)
		}
		r.Config.Probe = refProbeID
	}
	if r.Kind == alerts.KindSLO {
		if !e.refExists(sloKind.Kind, sloName) {
			return userErr("config.slo: SLO %q is not in the document nor in the account", sloName)
		}
		r.Config.SLO = refSLOID
	}
	var channels []string
	seen := map[string]bool{}
	for _, c := range sp.Channels {
		if seen[c] {
			continue
		}
		seen[c] = true
		if !e.refExists(channelKind.Kind, c) {
			return userErr("channels: NotificationChannel %q is not in the document nor in the account", c)
		}
		channels = append(channels, c)
	}
	if len(channels) > alerts.MaxRuleChannels {
		return userErr("channels: a rule can name at most %d channels", alerts.MaxRuleChannels)
	}
	if err := r.Validate(); err != nil {
		return err
	}
	*sp = alertRuleSpec{Name: r.Name, Kind: r.Kind, Config: r.Config, Op: r.Op, Threshold: r.Threshold, WindowS: r.WindowS, ForS: r.ForS,
		Severity: r.Severity, Environment: r.Environment, Enabled: r.Enabled, NotifyOn: r.NotifyOn, RenotifyEveryS: r.RenotifyEveryS, Channels: channels}
	if sameStrings(sp.NotifyOn, alerts.DefaultNotifyOn(sp.Kind)) {
		sp.NotifyOn = nil
	}
	if r.Kind == alerts.KindProbe {
		sp.Config.Probe = probeName
	}
	if r.Kind == alerts.KindSLO {
		sp.Config.SLO = sloName
	}
	return nil
}

// ruleOf resolves a canonical spec into a rule the store can save.
func ruleOf(e *configEnv, sp *alertRuleSpec) (*alerts.Rule, error) {
	r := &alerts.Rule{TenantID: e.sess.TenantID, Name: sp.Name, Kind: sp.Kind, Config: sp.Config, Op: sp.Op, Threshold: sp.Threshold, WindowS: sp.WindowS,
		ForS: sp.ForS, Severity: sp.Severity, Environment: sp.Environment, Enabled: sp.Enabled, NotifyOn: sp.NotifyOn, RenotifyEveryS: sp.RenotifyEveryS}
	var err error
	if r.Kind == alerts.KindProbe {
		if r.Config.Probe, err = e.refID(probeKind.Kind, sp.Config.Probe); err != nil {
			return nil, err
		}
	}
	if r.Kind == alerts.KindSLO {
		if r.Config.SLO, err = e.refID(sloKind.Kind, sp.Config.SLO); err != nil {
			return nil, err
		}
	}
	for _, c := range sp.Channels {
		id, err := e.refID(channelKind.Kind, c)
		if err != nil {
			return nil, err
		}
		r.ChannelIDs = append(r.ChannelIDs, id)
	}
	if err := r.Validate(); err != nil {
		return nil, err
	}
	return r, nil
}

func loadRules(e *configEnv, heartbeats bool) ([]*configItem, error) {
	views, err := e.s.alertStore().List(e.ctx, e.sess.TenantID)
	if err != nil {
		return nil, err
	}
	var out []*configItem
	for _, v := range views {
		if (v.Kind == alerts.KindHeartbeat) != heartbeats {
			continue
		}
		sp := ruleSpecOf(e, v)
		var spec any = sp
		if heartbeats {
			spec = heartbeatOf(sp)
		}
		out = append(out, &configItem{ID: v.ID, Label: v.Name, Spec: spec})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Label < out[j].Label })
	return out, nil
}

func ruleSpec(d *configDesired) *alertRuleSpec {
	if h, ok := d.Spec.(*heartbeatSpec); ok {
		return h.rule()
	}
	return d.Spec.(*alertRuleSpec)
}

func createRule(e *configEnv, tx pgx.Tx, d *configDesired) (string, error) {
	r, err := ruleOf(e, ruleSpec(d))
	if err != nil {
		return "", err
	}
	err = alerts.CreateTx(e.ctx, tx, e.s.cfg.Limits, r)
	return r.ID, err
}

func updateRule(e *configEnv, tx pgx.Tx, d *configDesired) error {
	r, err := ruleOf(e, ruleSpec(d))
	if err != nil {
		return err
	}
	r.ID = d.Cur.ID
	return alerts.UpdateTx(e.ctx, tx, r)
}

func removeRule(e *configEnv, tx pgx.Tx, it *configItem) error {
	return alerts.DeleteIn(e.ctx, tx, e.sess.TenantID, it.ID)
}

var alertRuleKind = &configKind{
	Kind: "AlertRule", Module: features.Alerts, Table: "alert_rules",
	newSpec: func() any { return &alertRuleSpec{Enabled: true} },
	load:    func(e *configEnv) ([]*configItem, error) { return loadRules(e, false) },
	prepare: func(e *configEnv, d *configDesired) error {
		sp := d.Spec.(*alertRuleSpec)
		if sp.Kind == alerts.KindHeartbeat {
			return userErr("kind: heartbeat rules are written as kind Heartbeat documents")
		}
		return prepareRule(e, sp)
	},
	create: createRule, update: updateRule, remove: removeRule,
}

var heartbeatKind = &configKind{
	Kind: "Heartbeat", Module: features.Alerts, Table: "alert_rules",
	newSpec: func() any { return &heartbeatSpec{Enabled: true} },
	load:    func(e *configEnv) ([]*configItem, error) { return loadRules(e, true) },
	prepare: func(e *configEnv, d *configDesired) error {
		sp := d.Spec.(*heartbeatSpec).rule()
		if err := prepareRule(e, sp); err != nil {
			return err
		}
		d.Spec = heartbeatOf(sp)
		return nil
	},
	create: createRule, update: updateRule, remove: removeRule,
}

// ---- registry -------------------------------------------------------------------

// configKinds in apply order: what others reference comes first; deletes
// run in reverse.
var configKinds = []*configKind{accessProfileKind, channelKind, sloKind, probeModuleKind, probeKind, dashboardKind, notebookKind, alertRuleKind, heartbeatKind}

func configKindOf(name string) *configKind {
	for _, k := range configKinds {
		if k.Kind == name {
			return k
		}
	}
	return nil
}

func configKindNames() []string {
	out := make([]string, len(configKinds))
	for i, k := range configKinds {
		out[i] = k.Kind
	}
	return out
}

// configNamespace: kinds that share a table share their names.
func configNamespace(kind string) string {
	if k := configKindOf(kind); k != nil && k.Table != "" {
		return k.Table
	}
	return kind
}

// ---- AccessProfile --------------------------------------------------------------

// accessProfileSpec is a profile of per-feature permissions (profiles.go).
// Assigning it to members is done in Members (who belongs where is not
// configuration).
type accessProfileSpec struct {
	Name        string            `json:"name"`
	Description string            `json:"description,omitempty"`
	Permissions map[string]string `json:"permissions"`
}

var accessProfileKind = &configKind{
	Kind: "AccessProfile", Admin: true, Table: "access_profiles",
	newSpec: func() any { return &accessProfileSpec{} },
	load: func(e *configEnv) ([]*configItem, error) {
		rows, err := e.s.store.DB.Query(e.ctx, `SELECT id, name, description, permissions, coalesce(config_name, '') FROM access_profiles WHERE tenant_id = $1 ORDER BY lower(name), id`, e.sess.TenantID)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		var out []*configItem
		for rows.Next() {
			var it configItem
			var sp accessProfileSpec
			var raw []byte
			if err := rows.Scan(&it.ID, &sp.Name, &sp.Description, &raw, &it.Name); err != nil {
				return nil, err
			}
			sp.Permissions = map[string]string{}
			_ = json.Unmarshal(raw, &sp.Permissions)
			it.Label, it.Spec, it.Stamped = sp.Name, &sp, it.Name != ""
			out = append(out, &it)
		}
		return out, rows.Err()
	},
	prepare: func(e *configEnv, d *configDesired) error {
		sp := d.Spec.(*accessProfileSpec)
		sp.Name = strings.TrimSpace(sp.Name)
		if sp.Name == "" || len(sp.Name) > 60 {
			return userErr("name must have 1 to 60 characters")
		}
		if len(sp.Description) > 300 {
			return userErr("description must have at most 300 characters")
		}
		if sp.Permissions == nil {
			sp.Permissions = map[string]string{}
		}
		if err := store.ValidatePermissions(sp.Permissions); err != nil {
			return userErr("%s", err.Error())
		}
		return nil
	},
	create: func(e *configEnv, tx pgx.Tx, d *configDesired) (string, error) {
		sp := d.Spec.(*accessProfileSpec)
		raw, _ := json.Marshal(sp.Permissions)
		var id string
		err := tx.QueryRow(e.ctx, `INSERT INTO access_profiles (tenant_id, name, description, permissions)
			SELECT $1, $2, $3, $4 WHERE (SELECT count(*) FROM access_profiles WHERE tenant_id = $1) < $5 RETURNING id`,
			e.sess.TenantID, sp.Name, sp.Description, raw, store.MaxProfiles).Scan(&id)
		if errors.Is(err, pgx.ErrNoRows) {
			return "", userErr("at most %d access profiles per account", store.MaxProfiles)
		}
		return id, err
	},
	update: func(e *configEnv, tx pgx.Tx, d *configDesired) error {
		sp := d.Spec.(*accessProfileSpec)
		raw, _ := json.Marshal(sp.Permissions)
		_, err := tx.Exec(e.ctx, `UPDATE access_profiles SET name = $3, description = $4, permissions = $5, updated_at = now() WHERE tenant_id = $1 AND id = $2`,
			e.sess.TenantID, d.Cur.ID, sp.Name, sp.Description, raw)
		if err == nil {
			e.s.profiles.clearTenant(e.sess.TenantID)
		}
		return err
	},
	remove: func(e *configEnv, tx pgx.Tx, it *configItem) error {
		_, err := tx.Exec(e.ctx, `DELETE FROM access_profiles WHERE tenant_id = $1 AND id = $2`, e.sess.TenantID, it.ID)
		if err == nil {
			e.s.profiles.clearTenant(e.sess.TenantID)
		}
		return err
	},
}
