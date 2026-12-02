package api

import (
	"context"
	"errors"
	"net/http"
	"net/mail"
	"regexp"
	"strings"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/keys"
	"github.com/nochaosio/nochaos/apps/services/internal/password"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

// Members and invitations of company accounts (docs/decisions.md D27).

var (
	inviteTokenRe = regexp.MustCompile(`^[0-9a-f]{64}$`)
	uuidRe        = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
)

func (s *Server) memberError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrNotFound), errors.Is(err, store.ErrInviteInvalid):
		writeError(w, http.StatusNotFound, err.Error())
	case errors.Is(err, store.ErrMemberLimit), errors.Is(err, store.ErrAlreadyMember), errors.Is(err, store.ErrInvitePending),
		errors.Is(err, store.ErrDuplicate):
		writeError(w, http.StatusConflict, err.Error())
	case errors.Is(err, store.ErrInvalidRole), errors.Is(err, store.ErrOwnerImmutable),
		errors.Is(err, store.ErrInviteEmail):
		writeError(w, http.StatusBadRequest, err.Error())
	default:
		s.internalError(w, err)
	}
}

func (s *Server) membersList(w http.ResponseWriter, r *http.Request, sess Session) {
	ctx := r.Context()
	t, err := s.store.Tenant(ctx, sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	ms, err := s.store.Members(ctx, sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"members": ms, "max_members": s.quota(ctx, t).Members, "kind": t.Kind})
}

func (s *Server) invitationsList(w http.ResponseWriter, r *http.Request, sess Session) {
	inv, err := s.store.Invitations(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, inv)
}

func (s *Server) invite(w http.ResponseWriter, r *http.Request, sess Session) {
	var req struct {
		Email string `json:"email"`
		Role  string `json:"role"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	req.Email = strings.TrimSpace(req.Email)
	if addr, err := mail.ParseAddress(req.Email); err != nil || addr.Address != req.Email {
		writeError(w, http.StatusBadRequest, "invalid email")
		return
	}
	// Only the owner hands out the admin role.
	if req.Role == store.RoleAdmin && sess.Role != store.RoleOwner {
		writeError(w, http.StatusForbidden, "only the owner can invite admins")
		return
	}
	ctx := s.auditCtx(r, sess, "member.invite", auditTarget{Type: "invitation", Label: strings.ToLower(req.Email)}, map[string]any{"role": req.Role})
	inv, token, err := s.store.CreateInvitation(ctx, sess.TenantID, req.Email, req.Role, sess.UserID)
	if err != nil {
		s.memberError(w, err)
		return
	}
	s.auditFlush(ctx)
	name := s.invitationAccountName(r.Context(), sess.TenantID)
	s.sendMail(inv.Email, "You were invited to "+name+" on nochaos",
		sess.Username+" invited you to join "+name+" as "+inv.Role+".\n\nAccept within 7 days: "+
			s.cfg.PublicURL+"/invite?token="+token+"\n")
	s.log.Info("invitation created", "tenant", sess.TenantID, "role", inv.Role, "by", sess.UserID)
	writeJSON(w, http.StatusCreated, inv)
}

// invitationAccountName names the account in an invitation: the
// organization's name, or for a personal account (no org name) the owner's
// ("ana's account"), else the account id. The subject read "You were
// invited to  on nochaos" for personal accounts (QA 2026-11).
func (s *Server) invitationAccountName(ctx context.Context, tenantID string) string {
	t, err := s.store.Tenant(ctx, tenantID)
	if err != nil {
		return accountDisplayName("", "", tenantID)
	}
	owner := ""
	if strings.TrimSpace(t.OrgName) == "" && t.UserID != "" {
		if u, err := s.store.UserByID(ctx, t.UserID); err == nil {
			owner = u.Username
		}
	}
	return accountDisplayName(t.OrgName, owner, tenantID)
}

func accountDisplayName(org, owner, tenantID string) string {
	if org = strings.TrimSpace(org); org != "" {
		return org
	}
	if owner = strings.TrimSpace(owner); owner != "" {
		return owner + "'s account"
	}
	return "account " + tenantID
}

func (s *Server) revokeInvitation(w http.ResponseWriter, r *http.Request, sess Session) {
	if !uuidRe.MatchString(r.PathValue("id")) {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	if err := s.store.RevokeInvitation(r.Context(), sess.TenantID, r.PathValue("id")); err != nil {
		s.memberError(w, err)
		return
	}
	s.audit(r, sess, "member.invite_revoke", auditTarget{Type: "invitation", ID: r.PathValue("id")}, nil)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) setMemberRole(w http.ResponseWriter, r *http.Request, sess Session) {
	var req struct {
		Role string `json:"role"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	user := r.PathValue("user")
	if !uuidRe.MatchString(user) {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	if user == sess.UserID {
		writeError(w, http.StatusBadRequest, "you cannot change your own role")
		return
	}
	cur, err := s.store.Role(r.Context(), sess.TenantID, user)
	if err != nil {
		s.memberError(w, store.ErrNotFound)
		return
	}
	// Admins manage members and viewers; only the owner manages admins.
	if (cur == store.RoleAdmin || req.Role == store.RoleAdmin) && sess.Role != store.RoleOwner {
		writeError(w, http.StatusForbidden, "only the owner can grant or change the admin role")
		return
	}
	if err := s.store.SetRole(r.Context(), sess.TenantID, user, req.Role); err != nil {
		s.memberError(w, err)
		return
	}
	s.roles.forget(sess.TenantID, user)
	s.profiles.forget(sess.TenantID, user)
	s.audit(r, sess, "member.role_change", s.memberTarget(r, user), map[string]any{"from": cur, "to": req.Role})
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) removeMember(w http.ResponseWriter, r *http.Request, sess Session) {
	user := r.PathValue("user")
	if user == "me" {
		user = sess.UserID // leaving the account
	} else {
		if !uuidRe.MatchString(user) {
			writeError(w, http.StatusNotFound, "not found")
			return
		}
		if !store.RoleAtLeast(sess.Role, store.RoleAdmin) {
			writeError(w, http.StatusForbidden, "only admins remove members")
			return
		}
		if cur, err := s.store.Role(r.Context(), sess.TenantID, user); err == nil && cur == store.RoleAdmin && sess.Role != store.RoleOwner {
			writeError(w, http.StatusForbidden, "only the owner can remove an admin")
			return
		}
	}
	target := s.memberTarget(r, user) // before: the label comes from the membership's user
	if err := s.store.RemoveMember(r.Context(), sess.TenantID, user); err != nil {
		s.memberError(w, err)
		return
	}
	s.roles.forget(sess.TenantID, user)
	s.profiles.forget(sess.TenantID, user)
	action := "member.remove"
	if user == sess.UserID {
		action = "member.leave"
	}
	s.audit(r, sess, action, target, nil)
	s.log.Info("member removed", "tenant", sess.TenantID, "user", user, "by", sess.UserID)
	w.WriteHeader(http.StatusNoContent)
}

// invitationInfo is public: the token itself is the credential.
func (s *Server) invitationInfo(w http.ResponseWriter, r *http.Request) {
	token := r.PathValue("token")
	if !inviteTokenRe.MatchString(token) {
		writeError(w, http.StatusNotFound, store.ErrInviteInvalid.Error())
		return
	}
	inv, err := s.store.InvitationByToken(r.Context(), token)
	if err != nil {
		s.memberError(w, err)
		return
	}
	_, uerr := s.store.UserByLogin(r.Context(), inv.Email)
	writeJSON(w, http.StatusOK, map[string]any{
		"org_name": inv.OrgName, "email": inv.Email, "role": inv.Role, "invited_by": inv.InvitedBy,
		"expires_at": inv.ExpiresAt, "user_exists": uerr == nil,
	})
}

// acceptInvitation creates the invited user and signs them in.
func (s *Server) acceptInvitation(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Token    string `json:"token"`
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	if !inviteTokenRe.MatchString(req.Token) {
		writeError(w, http.StatusNotFound, store.ErrInviteInvalid.Error())
		return
	}
	req.Username = strings.TrimSpace(req.Username)
	if !store.ValidUsername(req.Username) {
		writeError(w, http.StatusBadRequest, "username must be 3-32 chars: letters, digits, _ . -")
		return
	}
	if !s.allow(r.Context(), "token-ip", s.clientIP(r), maxTokenAttemptsIP, time.Hour) {
		writeError(w, http.StatusTooManyRequests, "too many attempts, try again later")
		return
	}
	hash, err := password.Hash(req.Password)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	u, inv, err := s.store.SignupFromInvitation(r.Context(), req.Token, req.Username, hash)
	if err != nil {
		s.memberError(w, err)
		return
	}
	s.auditUser(r, inv.TenantID, u, "member.join", map[string]any{"role": inv.Role, "invitation_id": inv.ID, "new_user": true})
	if err := s.newSession(r.Context(), w, u, inv.TenantID); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"tenant": inv.TenantID})
}

// joinWithInvitation lets a signed-in user accept an invitation sent to
// their own e-mail, then switches the session to that account.
func (s *Server) joinWithInvitation(w http.ResponseWriter, r *http.Request, sess Session) {
	var req struct {
		Token string `json:"token"`
	}
	if err := readJSON(r, &req); err != nil || !inviteTokenRe.MatchString(req.Token) {
		writeError(w, http.StatusNotFound, store.ErrInviteInvalid.Error())
		return
	}
	if sess.ReadOnly {
		writeError(w, http.StatusForbidden, "sign out of the shared account first")
		return
	}
	u, err := s.store.UserByID(r.Context(), sess.UserID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	inv, err := s.store.AcceptInvitation(r.Context(), req.Token, u)
	if err != nil {
		s.memberError(w, err)
		return
	}
	s.auditUser(r, inv.TenantID, u, "member.join", map[string]any{"role": inv.Role, "invitation_id": inv.ID})
	if err := s.rdb.HSet(r.Context(), keys.Session(sess.ID), "tenant", inv.TenantID).Err(); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"tenant": inv.TenantID})
}

// switchAccount moves the session to another account the user belongs to.
func (s *Server) switchAccount(w http.ResponseWriter, r *http.Request, sess Session) {
	var req struct {
		Tenant string `json:"tenant"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	if _, err := s.store.Role(r.Context(), req.Tenant, sess.UserID); err != nil {
		writeError(w, http.StatusNotFound, "account not found")
		return
	}
	t, err := s.store.Tenant(r.Context(), req.Tenant)
	if err != nil || t.Status == store.StatusDeleted {
		writeError(w, http.StatusNotFound, "account not found")
		return
	}
	if err := s.rdb.HSet(r.Context(), keys.Session(sess.ID), "tenant", t.ID).Err(); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"tenant": t.ID})
}

// memberTarget names a member for the audit log: user id and email.
func (s *Server) memberTarget(r *http.Request, user string) auditTarget {
	t := auditTarget{Type: "member", ID: user}
	if u, err := s.store.UserByID(r.Context(), user); err == nil {
		t.Label = u.Email
	}
	return t
}
