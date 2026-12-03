package api

import (
	"context"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"

	"github.com/nochaosio/nochaos/apps/services/internal/audit"
	"github.com/nochaosio/nochaos/apps/services/internal/dataexport"
)

// Data export (issue #35, docs/data-export.md): a copy of the
// organization's telemetry in its own S3-compatible bucket. The API keeps
// the destination; the data-export service does the copying.

// dataExportBody is what the portal sends. An empty secret_key keeps the
// stored one: the API never returns it, so the portal cannot send it back.
type dataExportBody struct {
	dataexport.Destination
	SecretKey string `json:"secret_key"`
}

type dataExportView struct {
	Available  bool                    `json:"available"` // the platform has a key to seal secrets
	Allowed    bool                    `json:"allowed"`   // the plan allows it
	Configured bool                    `json:"configured"`
	SecretSet  bool                    `json:"secret_set"`
	Signals    []dataexport.Signal     `json:"all_signals"`
	Dest       *dataexport.Destination `json:"destination"`
	Status     *dataexport.Status      `json:"status"`
}

func (s *Server) dataExportStore() *dataexport.Store {
	return &dataexport.Store{DB: s.store.DB, Cipher: s.cfg.DataExportCipher}
}

// dataExportAllowed reads the plan; nil error and false means the plan does
// not include it.
func (s *Server) dataExportAllowed(ctx context.Context, tenantID string) (bool, error) {
	t, err := s.store.Tenant(ctx, tenantID)
	if err != nil {
		return false, err
	}
	return s.quota(ctx, t).DataExport, nil
}

func (s *Server) dataExportGet(w http.ResponseWriter, r *http.Request, sess Session) {
	allowed, err := s.dataExportAllowed(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	v := dataExportView{Available: s.cfg.DataExportCipher != nil, Allowed: allowed, Signals: dataexport.AllSignals}
	d, st, err := s.dataExportStore().Get(r.Context(), sess.TenantID)
	switch {
	case errors.Is(err, dataexport.ErrNotFound):
	case err != nil:
		s.internalError(w, err)
		return
	default:
		v.Configured, v.SecretSet, v.Dest, v.Status = true, true, &d, &st
	}
	writeJSON(w, http.StatusOK, v)
}

// dataExportDecode reads and validates the body; with keepSecret, an empty
// secret is filled from the stored destination (for the test).
func (s *Server) dataExportDecode(w http.ResponseWriter, r *http.Request, sess Session, keepSecret bool) (dataexport.Destination, bool) {
	if s.cfg.DataExportCipher == nil {
		writeError(w, http.StatusServiceUnavailable, dataexport.ErrNoKey.Error())
		return dataexport.Destination{}, false
	}
	allowed, err := s.dataExportAllowed(r.Context(), sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return dataexport.Destination{}, false
	}
	if !allowed {
		writeError(w, http.StatusForbidden, "your plan does not include data export")
		return dataexport.Destination{}, false
	}
	var b dataExportBody
	if err := readJSON(r, &b); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return dataexport.Destination{}, false
	}
	d := b.Destination
	d.TenantID, d.SecretKey = sess.TenantID, b.SecretKey
	d.Normalize()
	if err := d.Validate(); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return dataexport.Destination{}, false
	}
	if len(d.SecretKey) > 1024 {
		writeError(w, http.StatusBadRequest, "secret key is too long")
		return dataexport.Destination{}, false
	}
	if keepSecret && d.SecretKey == "" {
		stored, err := s.dataExportStore().WithSecret(r.Context(), sess.TenantID)
		if errors.Is(err, dataexport.ErrNotFound) {
			writeError(w, http.StatusBadRequest, "secret key is required")
			return dataexport.Destination{}, false
		}
		if err != nil {
			s.internalError(w, err)
			return dataexport.Destination{}, false
		}
		d.SecretKey = stored.SecretKey
	}
	return d, true
}

func (s *Server) dataExportPut(w http.ResponseWriter, r *http.Request, sess Session) {
	d, ok := s.dataExportDecode(w, r, sess, false)
	if !ok {
		return
	}
	old, _, oldErr := s.dataExportStore().Get(r.Context(), sess.TenantID)
	details := map[string]any{"enabled": d.Enabled, "endpoint": d.Endpoint, "bucket": d.Bucket, "prefix": d.Prefix, "signals": d.Signals,
		"secret_changed": d.SecretKey != ""}
	if oldErr == nil {
		details["was"] = map[string]any{"enabled": old.Enabled, "endpoint": old.Endpoint, "bucket": old.Bucket, "prefix": old.Prefix, "signals": old.Signals}
	}
	ev := s.auditEvent(r, sess, "data_export.update", auditTarget{Type: "data_export", ID: sess.TenantID, Label: d.Bucket}, details)
	err := pgx.BeginFunc(r.Context(), s.store.DB, func(tx pgx.Tx) error {
		if err := s.dataExportStore().Put(r.Context(), tx, d); err != nil {
			return err
		}
		return audit.Write(r.Context(), tx, ev)
	})
	var ve dataexport.ValidationError
	if errors.As(err, &ve) {
		writeError(w, http.StatusBadRequest, ve.Msg)
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	s.dataExportChanged(r.Context(), sess.TenantID)
	s.log.Info("data export updated", "tenant", sess.TenantID, "enabled", d.Enabled, "signals", d.Signals)
	s.dataExportGet(w, r, sess)
}

func (s *Server) dataExportDelete(w http.ResponseWriter, r *http.Request, sess Session) {
	ev := s.auditEvent(r, sess, "data_export.delete", auditTarget{Type: "data_export", ID: sess.TenantID}, nil)
	var found bool
	err := pgx.BeginFunc(r.Context(), s.store.DB, func(tx pgx.Tx) error {
		var err error
		if found, err = s.dataExportStore().Delete(r.Context(), tx, sess.TenantID); err != nil || !found {
			return err
		}
		return audit.Write(r.Context(), tx, ev)
	})
	if err != nil {
		s.internalError(w, err)
		return
	}
	if !found {
		writeError(w, http.StatusNotFound, "no data export destination")
		return
	}
	s.dataExportChanged(r.Context(), sess.TenantID)
	w.WriteHeader(http.StatusNoContent)
}

// dataExportTest writes and deletes a small object with the values in the
// form (saved or not), so a wrong key or policy shows before data flows.
func (s *Server) dataExportTest(w http.ResponseWriter, r *http.Request, sess Session) {
	d, ok := s.dataExportDecode(w, r, sess, true)
	if !ok {
		return
	}
	if s.cfg.DataExportUploader == nil {
		writeError(w, http.StatusServiceUnavailable, "data export is not configured on this platform")
		return
	}
	// A test never touches the cached client of the saved destination.
	d.TenantID = ""
	if err := s.cfg.DataExportUploader.Test(r.Context(), d); err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "object": dataexport.TestKey(d.Prefix)})
}

// dataExportChanged tells the data-export service to reload now. On
// failure it still reloads within its poll interval.
func (s *Server) dataExportChanged(ctx context.Context, tenantID string) {
	if err := s.rdb.Publish(ctx, dataexport.ChanChanged, tenantID).Err(); err != nil {
		s.log.Warn("publish data export change", "tenant", tenantID, "err", err)
	}
}
