package testedition

import (
	"errors"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/nochaosio/nochaos/apps/services/pkg/extension"
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// SignUp is a minimal POST /api/auth/signup extension (an edition with
// public sign-up brings its own): the platform's tests create their
// accounts through it, pending until Start or the e-mail verification.
type SignUp struct{ h extension.Host }

var _ extension.API = (*SignUp)(nil)

// Name implements extension.API.
func (*SignUp) Name() string { return "test-signup" }

// Register implements extension.API.
func (x *SignUp) Register(h extension.Host, r extension.Registrar) {
	x.h = h
	r.Public("POST /api/auth/signup", x.signup)
}

func (x *SignUp) signup(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email, Username, Password string
		AccountType               string `json:"account_type"`
		Company                   string `json:"company"`
	}
	if err := extension.ReadJSON(r, &req); err != nil {
		extension.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	if extension.ReservedUsername(req.Username) || !extension.ValidUsername(req.Username) {
		extension.WriteError(w, http.StatusBadRequest, "invalid username")
		return
	}
	kind := signals.Kind(req.AccountType)
	if kind == "" {
		kind = signals.Personal
	}
	if kind == signals.Company && !extension.ValidOrgName(strings.TrimSpace(req.Company)) {
		extension.WriteError(w, http.StatusBadRequest, "company name must have 2 to 80 characters")
		return
	}
	hash, err := extension.HashPassword(req.Password)
	if err != nil {
		extension.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx := r.Context()
	var user, tenant, key string
	err = pgx.BeginFunc(ctx, x.h.DB(), func(tx pgx.Tx) error {
		var err error
		user, tenant, key, err = extension.CreateSignUp(ctx, tx, extension.SignUp{Email: req.Email, Username: req.Username, PasswordHash: hash,
			VerifyToken: extension.RandomToken(24), Kind: kind, OrgName: strings.TrimSpace(req.Company), Plan: Catalog{}.DefaultPlan(kind)})
		return err
	})
	switch {
	case errors.Is(err, extension.ErrDuplicate):
		extension.WriteError(w, http.StatusConflict, err.Error())
		return
	case errors.Is(err, extension.ErrInvalidKind):
		extension.WriteError(w, http.StatusBadRequest, err.Error())
		return
	case err != nil:
		x.h.InternalError(w, err)
		return
	}
	if err := x.h.SetTenantState(ctx, tenant, signals.StatusPending, Catalog{}.DefaultPlan(kind)); err != nil {
		x.h.InternalError(w, err)
		return
	}
	if err := x.h.PutIngestKey(ctx, tenant, signals.DefaultEnvironment, key); err != nil {
		x.h.InternalError(w, err)
		return
	}
	if err := x.h.StartSession(ctx, w, user, tenant); err != nil {
		x.h.InternalError(w, err)
		return
	}
	extension.WriteJSON(w, http.StatusCreated, map[string]any{"tenant": tenant, "token": key})
}
