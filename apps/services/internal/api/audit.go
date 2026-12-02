package api

import (
	"context"
	"encoding/csv"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/audit"
	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

// Account audit log (docs/audit.md). Every audited change goes through
// auditEvent: handlers whose store call runs a transaction pass auditCtx's
// context to it (the row is written inside that transaction) and call
// auditFlush after it succeeds; the others call s.audit after the change.

// auditRoutes: reading and exporting the log (owner and admin, roles.go).
func (s *Server) auditRoutes(rt routes) {
	rt.authed("GET /api/audit", s.auditList)
	rt.authed("GET /api/audit/export", s.auditExport)
}

// auditTarget names what an action changed.
type auditTarget struct {
	Type, ID, Label string
}

// auditEvent describes an action of the session's caller.
func (s *Server) auditEvent(r *http.Request, sess Session, action string, t auditTarget, details map[string]any) audit.Event {
	kind := audit.KindUser
	if sess.MCP {
		kind = audit.KindAPIKey
		if details == nil {
			details = map[string]any{}
		}
		details["mcp_key_id"] = sess.MCPTokenID
	}
	e := audit.Event{
		TenantID: sess.TenantID, ActorUserID: sess.UserID, ActorKind: kind, Action: action,
		TargetType: t.Type, TargetID: t.ID, TargetLabel: t.Label,
		IP: s.clientIP(r), UserAgent: r.UserAgent(), Details: details,
	}
	if s.store != nil && sess.UserID != "" {
		if u, err := s.store.UserByID(r.Context(), sess.UserID); err == nil {
			e.ActorEmail = u.Email
		}
	}
	return e
}

// auditCtx returns the request context carrying the event, for a store call
// that writes it inside its transaction.
func (s *Server) auditCtx(r *http.Request, sess Session, action string, t auditTarget, details map[string]any) context.Context {
	return audit.With(r.Context(), s.auditEvent(r, sess, action, t, details))
}

// auditFlush writes the event ctx carries unless the transaction already
// did. The change already happened: a failure is logged, never returned.
func (s *Server) auditFlush(ctx context.Context) {
	if s.store == nil {
		return
	}
	if err := audit.Flush(ctx, s.store.DB); err != nil {
		s.auditFailed(err)
	}
}

// audit writes an event right after a successful change.
func (s *Server) audit(r *http.Request, sess Session, action string, t auditTarget, details map[string]any) {
	s.auditWrite(r.Context(), s.auditEvent(r, sess, action, t, details))
}

// auditUser writes an event for a known user acting without a session in
// tenantID (sign-in, password reset, joining with an invitation).
func (s *Server) auditUser(r *http.Request, tenantID string, u store.User, action string, details map[string]any) {
	s.auditWrite(r.Context(), audit.Event{
		TenantID: tenantID, ActorUserID: u.ID, ActorEmail: u.Email, ActorKind: audit.KindUser, Action: action,
		TargetType: "user", TargetID: u.ID, TargetLabel: u.Username,
		IP: s.clientIP(r), UserAgent: r.UserAgent(), Details: details,
	})
}

// auditUserAccounts writes the event in every account the user belongs to,
// so each account's admins see what happened to one of their members.
func (s *Server) auditUserAccounts(r *http.Request, u store.User, action string, details map[string]any) {
	s.auditAccountsOf(r.Context(), s.clientIP(r), r.UserAgent(), u, action, details)
}

// auditUserAccountsAsync is auditUserAccounts off the request path: a failed
// sign-in must answer in the same time for known and unknown logins, or the
// extra writes would tell which logins exist.
const auditAsyncTimeout = 10 * time.Second

func (s *Server) auditUserAccountsAsync(r *http.Request, u store.User, action string, details map[string]any) {
	// Detached from the request, but bounded: a stuck database must not
	// pile up one goroutine per failed sign-in.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), auditAsyncTimeout)
	ip, ua := s.clientIP(r), r.UserAgent()
	go func() {
		defer cancel()
		s.auditAccountsOf(ctx, ip, ua, u, action, details)
	}()
}

func (s *Server) auditAccountsOf(ctx context.Context, ip, ua string, u store.User, action string, details map[string]any) {
	if s.store == nil || u.ReadOnly {
		return
	}
	accounts, err := s.store.Accounts(ctx, u.ID)
	if err != nil {
		s.auditFailed(err)
		return
	}
	for _, a := range accounts {
		if a.Status == store.StatusSuspended || a.Status == store.StatusDeleted {
			continue // purged, or about to be: never write rows back
		}
		s.auditWrite(ctx, audit.Event{
			TenantID: a.TenantID, ActorUserID: u.ID, ActorEmail: u.Email, ActorKind: audit.KindUser, Action: action,
			TargetType: "user", TargetID: u.ID, TargetLabel: u.Username, IP: ip, UserAgent: ua, Details: details,
		})
	}
}

func (s *Server) auditWrite(ctx context.Context, e audit.Event) {
	if s.store == nil {
		return
	}
	if err := s.store.WriteAudit(ctx, e); err != nil {
		s.auditFailed(err)
	}
}

func (s *Server) auditFailed(err error) {
	s.log.Error("audit event not written", "err", err)
	if s.m != nil {
		s.m.Inc("oop_api_audit_write_errors_total")
	}
}

// auditFilter reads from, to (RFC 3339 or YYYY-MM-DD; to is exclusive, a
// date means the end of that day), actor, action and cursor.
func auditFilter(r *http.Request) (store.AuditFilter, error) {
	q := r.URL.Query()
	f := store.AuditFilter{Actor: q.Get("actor"), Action: q.Get("action"), Cursor: q.Get("cursor")}
	var err error
	if f.From, err = auditTime(q.Get("from"), false); err != nil {
		return f, errors.New("from must be a date (2026-11-01) or an RFC 3339 time")
	}
	if f.To, err = auditTime(q.Get("to"), true); err != nil {
		return f, errors.New("to must be a date (2026-11-30) or an RFC 3339 time")
	}
	if len(f.Actor) > 200 || len(f.Action) > 64 {
		return f, errors.New("actor or action filter too long")
	}
	f.Limit = 50
	if v := q.Get("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 {
			return f, errors.New("limit must be a positive number")
		}
		f.Limit = min(n, store.MaxAuditPage)
	}
	return f, nil
}

func auditTime(v string, end bool) (time.Time, error) {
	if v == "" {
		return time.Time{}, nil
	}
	if t, err := time.Parse(time.RFC3339, v); err == nil {
		return t, nil
	}
	t, err := time.Parse("2006-01-02", v)
	if err != nil {
		return time.Time{}, err
	}
	if end {
		t = t.AddDate(0, 0, 1)
	}
	return t, nil
}

// auditList answers GET /api/audit: one page, newest first.
func (s *Server) auditList(w http.ResponseWriter, r *http.Request, sess Session) {
	f, err := auditFilter(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	events, next, err := s.store.AuditEvents(r.Context(), sess.TenantID, f)
	if errors.Is(err, store.ErrBadCursor) {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"events": events, "next_cursor": next})
}

// auditExportMax bounds one CSV export; narrow the dates for more.
const auditExportMax = 50_000

// auditExport answers GET /api/audit/export: the same filter as a CSV file.
func (s *Server) auditExport(w http.ResponseWriter, r *http.Request, sess Session) {
	f, err := auditFilter(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	f.Limit = store.MaxAuditPage
	first, next, err := s.store.AuditEvents(r.Context(), sess.TenantID, f)
	if errors.Is(err, store.ErrBadCursor) {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="audit-`+sess.TenantID+`-`+time.Now().UTC().Format("20060102")+`.csv"`)
	w.Header().Set("Cache-Control", "no-store")
	cw := csv.NewWriter(w)
	_ = cw.Write([]string{"at", "actor_email", "actor_kind", "actor_user_id", "action", "target_type", "target_id", "target_label", "ip", "user_agent", "details"})
	n := 0
	page := first
	for {
		for _, e := range page {
			_ = cw.Write([]string{e.At.UTC().Format(time.RFC3339), csvCell(e.ActorEmail), e.ActorKind, e.ActorUserID, e.Action,
				csvCell(e.TargetType), csvCell(e.TargetID), csvCell(e.TargetLabel), csvCell(e.IP), csvCell(e.UserAgent), csvCell(string(e.Details))})
			n++
		}
		if next == "" || n >= auditExportMax {
			break
		}
		f.Cursor = next
		if page, next, err = s.store.AuditEvents(r.Context(), sess.TenantID, f); err != nil {
			s.log.Error("audit export", "tenant", sess.TenantID, "err", err)
			break
		}
	}
	cw.Flush()
}

// csvCell keeps a spreadsheet from running a cell as a formula.
func csvCell(v string) string {
	if v != "" && strings.ContainsRune("=+-@\t\r", rune(v[0])) {
		return "'" + v
	}
	return v
}
