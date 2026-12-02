package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

// Access profiles (docs/access-profiles.md): per-feature permissions that
// narrow a member's role. For each module a profile names: none (the
// feature does not exist for them), read (look, never change) or write (what
// the role allows). Owners and admins never hold one.

func encodeProfile(name string, perms map[string]string, ok bool, err error) (string, error) {
	if err != nil || !ok {
		return "", err
	}
	b, _ := json.Marshal(perms)
	return name + "\n" + string(b), nil
}

// profileOf is the member's profile (cached like the role).
func (s *Server) profileOf(ctx context.Context, sess Session) (string, map[string]string, bool) {
	if s.profiles == nil || sess.UserID == "" || sess.MCP || sess.ConfigKey || sess.ReadOnly {
		return "", nil, false
	}
	raw, err := s.profiles.get(ctx, sess.TenantID, sess.UserID)
	if err != nil || raw == "" {
		return "", nil, false
	}
	name, js, _ := strings.Cut(raw, "\n")
	perms := map[string]string{}
	if json.Unmarshal([]byte(js), &perms) != nil {
		return "", nil, false
	}
	return name, perms, true
}

// profileDenied is the message when the member's profile does not allow
// this call, "" when it does. A call of several modules needs all of them.
func (s *Server) profileDenied(ctx context.Context, sess Session, method, path string) string {
	mods := modulesFor(path)
	if len(mods) == 0 {
		return ""
	}
	name, perms, ok := s.profileOf(ctx, sess)
	if !ok {
		return ""
	}
	write := method != http.MethodGet && method != http.MethodHead && requiredRole(method, path) != store.RoleViewer
	for _, m := range mods {
		switch perms[string(m)] {
		case store.AccessNone:
			return "your access profile (" + name + ") has no access to " + string(m) + ": ask an admin of the account"
		case store.AccessRead:
			if write {
				return "your access profile (" + name + ") can read " + string(m) + " but not change it: ask an admin of the account"
			}
		}
	}
	return ""
}

type profileBody struct {
	Name        string            `json:"name"`
	Description string            `json:"description"`
	Permissions map[string]string `json:"permissions"`
}

func profileError(w http.ResponseWriter, err error) bool {
	switch {
	case err == nil:
		return false
	case errors.Is(err, store.ErrProfileNotFound), errors.Is(err, store.ErrNoAccess):
		writeError(w, http.StatusNotFound, err.Error())
	case malformedID(err): // a member or profile id that is not an id
		writeError(w, http.StatusNotFound, "not found")
	case errors.Is(err, store.ErrProfileName):
		writeError(w, http.StatusConflict, err.Error())
	case errors.Is(err, store.ErrProfileLimit), errors.Is(err, store.ErrProfileManager):
		writeError(w, http.StatusUnprocessableEntity, err.Error())
	default:
		if strings.Contains(err.Error(), "must") || strings.Contains(err.Error(), "unknown feature") {
			writeError(w, http.StatusUnprocessableEntity, err.Error())
		} else {
			writeError(w, http.StatusInternalServerError, "could not save the access profile")
		}
	}
	return true
}

func (s *Server) profilesList(w http.ResponseWriter, r *http.Request, sess Session) {
	list, err := s.store.Profiles(r.Context(), sess.TenantID)
	if profileError(w, err) {
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"profiles": list, "features": store.ModuleNames(), "levels": []string{store.AccessNone, store.AccessRead, store.AccessWrite}})
}

func (s *Server) profileCreate(w http.ResponseWriter, r *http.Request, sess Session) {
	var b profileBody
	if err := readJSON(r, &b); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	p, err := s.store.CreateProfile(r.Context(), sess.TenantID, b.Name, b.Description, b.Permissions)
	if profileError(w, err) {
		return
	}
	s.audit(r, sess, "profile.create", auditTarget{Type: "access_profile", ID: p.ID, Label: p.Name}, map[string]any{"name": p.Name, "permissions": p.Permissions})
	writeJSON(w, http.StatusCreated, p)
}

func (s *Server) profileUpdate(w http.ResponseWriter, r *http.Request, sess Session) {
	var b profileBody
	if err := readJSON(r, &b); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	id := r.PathValue("id")
	if profileError(w, s.store.UpdateProfile(r.Context(), sess.TenantID, id, b.Name, b.Description, b.Permissions)) {
		return
	}
	s.profiles.clearTenant(sess.TenantID)
	s.audit(r, sess, "profile.update", auditTarget{Type: "access_profile", ID: id, Label: b.Name}, map[string]any{"name": b.Name, "permissions": b.Permissions})
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) profileDelete(w http.ResponseWriter, r *http.Request, sess Session) {
	id := r.PathValue("id")
	if profileError(w, s.store.DeleteProfile(r.Context(), sess.TenantID, id)) {
		return
	}
	s.profiles.clearTenant(sess.TenantID)
	s.audit(r, sess, "profile.delete", auditTarget{Type: "access_profile", ID: id}, nil)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) memberProfileSet(w http.ResponseWriter, r *http.Request, sess Session) {
	var b struct {
		ProfileID string `json:"profile_id"`
	}
	if err := readJSON(r, &b); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	user := r.PathValue("user")
	if profileError(w, s.store.AssignProfile(r.Context(), sess.TenantID, user, b.ProfileID)) {
		return
	}
	s.profiles.forget(sess.TenantID, user)
	s.audit(r, sess, "member.profile", s.memberTarget(r, user), map[string]any{"profile_id": b.ProfileID})
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) profilesRoutes(rt routes) {
	rt.authed("GET /api/profiles", s.profilesList)
	rt.authed("POST /api/profiles", s.profileCreate)
	rt.authed("PUT /api/profiles/{id}", s.profileUpdate)
	rt.authed("DELETE /api/profiles/{id}", s.profileDelete)
	rt.authed("PUT /api/members/{user}/profile", s.memberProfileSet)
}
