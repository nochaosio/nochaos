package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/envs"
	"github.com/nochaosio/nochaos/apps/services/internal/objstore"
	"github.com/nochaosio/nochaos/apps/services/internal/rum"
	"github.com/nochaosio/nochaos/apps/services/internal/rumstore"
)

// parseSessionQuery translates the query string, rejecting anything
// malformed rather than silently ignoring it: a filter that is quietly
// dropped shows the wrong data with full confidence.
func (s *Server) parseSessionQuery(r *http.Request, sess Session) (*rumstore.Query, error) {
	v := r.URL.Query()
	_, d, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		return nil, err
	}
	envList, err := envs.Parse(v.Get("env"))
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	q := &rumstore.Query{
		TenantID: sess.TenantID, Environments: envList, From: now.Add(-d), To: now,
		Text: strings.TrimSpace(v.Get("q")), UserID: v.Get("user_id"), UserEmail: v.Get("user_email"),
		Browsers: v["browser"], OSes: v["os"], Devices: v["device_type"], Countries: v["country"], Statuses: v["status"],
		URLPrefix: v.Get("url"), Sort: rumstore.Sort(v.Get("sort")), Order: v.Get("order"), Cursor: v.Get("cursor"),
		Attributes: attrParams(r),
	}
	if raw := v.Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > 100 {
			return nil, errors.New("limit must be an integer between 1 and 100")
		}
		q.Limit = n
	}
	if q.MinDurationMs, err = optInt(v.Get("min_duration_ms")); err != nil {
		return nil, errors.New("min_duration_ms must be an integer")
	}
	if q.MaxDurationMs, err = optInt(v.Get("max_duration_ms")); err != nil {
		return nil, errors.New("max_duration_ms must be an integer")
	}
	if q.HasErrors, err = optBool(v.Get("has_errors")); err != nil {
		return nil, errors.New("has_errors must be true or false")
	}
	if q.HasRageClicks, err = optBool(v.Get("has_rage_clicks")); err != nil {
		return nil, errors.New("has_rage_clicks must be true or false")
	}
	for _, st := range q.Statuses {
		switch rum.Status(st) {
		case rum.StatusActive, rum.StatusClosed, rum.StatusExpired:
		default:
			return nil, errors.New("status must be one of active, closed, expired")
		}
	}
	if raw := v.Get("sort"); raw != "" && !q.Sort.Valid() {
		return nil, errors.New("sort must be one of started_at, duration, errors, events")
	}
	return q, nil
}

func optInt(raw string) (*int64, error) {
	if raw == "" {
		return nil, nil
	}
	n, err := strconv.ParseInt(raw, 10, 64)
	if err != nil {
		return nil, err
	}
	return &n, nil
}

func optBool(raw string) (*bool, error) {
	if raw == "" {
		return nil, nil
	}
	b, err := strconv.ParseBool(raw)
	if err != nil {
		return nil, err
	}
	return &b, nil
}

func (s *Server) sessionsSearch(w http.ResponseWriter, r *http.Request, sess Session) {
	q, err := s.parseSessionQuery(r, sess)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := s.rum.Search(r.Context(), *q)
	if err != nil {
		if strings.Contains(err.Error(), "invalid cursor") {
			writeError(w, http.StatusBadRequest, "invalid cursor")
			return
		}
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// loadSession fetches a session of the tenant or answers 404.
func (s *Server) loadSession(w http.ResponseWriter, r *http.Request, tenant, id string) (*rum.Session, bool) {
	if !rum.ValidID(id) {
		writeError(w, http.StatusNotFound, "session not found")
		return nil, false
	}
	m, err := s.rum.Get(r.Context(), tenant, id)
	if errors.Is(err, rumstore.ErrNotFound) {
		writeError(w, http.StatusNotFound, "session not found")
		return nil, false
	}
	if err != nil {
		s.internalError(w, err)
		return nil, false
	}
	return m, true
}

func (s *Server) sessionGet(w http.ResponseWriter, r *http.Request, sess Session) {
	m, ok := s.loadSession(w, r, sess.TenantID, r.PathValue("id"))
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, m)
}

func (s *Server) sessionEvents(w http.ResponseWriter, r *http.Request, sess Session) {
	m, ok := s.loadSession(w, r, sess.TenantID, r.PathValue("id"))
	if !ok {
		return
	}
	s.streamEvents(w, r, m)
}

// streamEvents writes a session's events as NDJSON (one rrweb event per
// line) so the player starts rendering after the first chunk, instead of
// waiting for a multi-megabyte array; ?from=&to= (ms offsets) skip chunks
// outside the window without opening them. Accept: application/json gets
// a plain array for simpler consumers.
func (s *Server) streamEvents(w http.ResponseWriter, r *http.Request, m *rum.Session) {
	if s.objects == nil {
		writeError(w, http.StatusServiceUnavailable, "session replay storage is not configured")
		return
	}
	if !m.Replay {
		writeError(w, http.StatusNotFound, "this session has no recording: the plan it was recorded under does not include session replay")
		return
	}
	fromMs, toMs, err := offsetWindow(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	accept := r.Header.Get("Accept")
	asArray := strings.Contains(accept, "application/json") && !strings.Contains(accept, "x-ndjson")
	// A closed session's bytes never change: safe to cache for the session
	// cookie's lifetime. An active one is still growing.
	if m.Status == rum.StatusActive {
		w.Header().Set("Cache-Control", "no-store")
	} else {
		w.Header().Set("Cache-Control", "private, max-age=3600")
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Session-Events", strconv.Itoa(m.EventCount))
	if m.HasGaps {
		w.Header().Set("X-Session-Lossy", "true")
	}
	if asArray {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
	} else {
		w.Header().Set("Content-Type", "application/x-ndjson; charset=utf-8")
	}
	w.WriteHeader(http.StatusOK)
	flusher, _ := w.(http.Flusher)
	startMs := m.StartedAt.UnixMilli()
	written := 0
	if asArray {
		_, _ = io.WriteString(w, "[")
	}
	for _, chunk := range m.Chunks {
		if !chunkOverlaps(chunk, startMs, fromMs, toMs) {
			continue
		}
		events, err := s.readChunk(r.Context(), chunk.Key)
		if err != nil {
			// The response is committed: log and stop. A truncated replay
			// beats a hung request.
			s.log.Error("read chunk", "session", m.SessionID, "chunk", chunk.Key, "err", err)
			break
		}
		for _, raw := range events {
			if !eventInWindow(raw, startMs, fromMs, toMs) {
				continue
			}
			if asArray && written > 0 {
				_, _ = io.WriteString(w, ",")
			}
			if _, err := w.Write(raw); err != nil {
				return // the client went away mid-replay
			}
			if !asArray {
				_, _ = io.WriteString(w, "\n")
			}
			written++
		}
		// Flush per chunk, not per event: thousands of tiny writes buy nothing.
		if flusher != nil {
			flusher.Flush()
		}
	}
	if asArray {
		_, _ = io.WriteString(w, "]")
	}
	if flusher != nil {
		flusher.Flush()
	}
}

func (s *Server) readChunk(ctx context.Context, key string) ([]json.RawMessage, error) {
	body, err := s.objects.OpenChunk(ctx, key)
	if err != nil {
		return nil, err
	}
	defer body.Close()
	var events []json.RawMessage
	if err := json.NewDecoder(body).Decode(&events); err != nil {
		return nil, fmt.Errorf("decode chunk %s: %w", key, err)
	}
	return events, nil
}

func offsetWindow(r *http.Request) (fromMs, toMs int64, err error) {
	v := r.URL.Query()
	toMs = -1
	if raw := v.Get("from"); raw != "" {
		if fromMs, err = strconv.ParseInt(raw, 10, 64); err != nil || fromMs < 0 {
			return 0, 0, errors.New("from must be a non-negative offset in milliseconds")
		}
	}
	if raw := v.Get("to"); raw != "" {
		if toMs, err = strconv.ParseInt(raw, 10, 64); err != nil || toMs < 0 {
			return 0, 0, errors.New("to must be a non-negative offset in milliseconds")
		}
	}
	if toMs >= 0 && toMs < fromMs {
		return 0, 0, errors.New("to must not be smaller than from")
	}
	return fromMs, toMs, nil
}

// chunkOverlaps skips chunks outside the window without opening them.
// Chunk 1 carries the full snapshot and is never skipped.
func chunkOverlaps(c rum.ChunkRef, startMs, fromMs, toMs int64) bool {
	if c.Seq == 1 {
		return true
	}
	if c.EndTS-startMs < fromMs {
		return false
	}
	if toMs >= 0 && c.StartTS-startMs > toMs {
		return false
	}
	return true
}

// eventInWindow filters one event by offset. Snapshots and meta events
// always pass: dropping them leaves the Replayer without a DOM.
func eventInWindow(raw json.RawMessage, startMs, fromMs, toMs int64) bool {
	if fromMs == 0 && toMs < 0 {
		return true
	}
	var probe struct {
		Type      int   `json:"type"`
		Timestamp int64 `json:"timestamp"`
	}
	if err := json.Unmarshal(raw, &probe); err != nil {
		return true
	}
	if probe.Type == rum.EventTypeFullSnapshot || probe.Type == rum.EventTypeMeta {
		return true
	}
	offset := probe.Timestamp - startMs
	if offset < fromMs {
		return false
	}
	return toMs < 0 || offset <= toMs
}

func (s *Server) sessionChunk(w http.ResponseWriter, r *http.Request, sess Session) {
	m, ok := s.loadSession(w, r, sess.TenantID, r.PathValue("id"))
	if !ok {
		return
	}
	if s.objects == nil || !m.Replay {
		writeError(w, http.StatusNotFound, "no recording")
		return
	}
	seq, err := strconv.Atoi(r.PathValue("seq"))
	if err != nil || seq < 1 {
		writeError(w, http.StatusBadRequest, "seq must be a positive integer")
		return
	}
	var ref *rum.ChunkRef
	for i := range m.Chunks {
		if m.Chunks[i].Seq == seq {
			ref = &m.Chunks[i]
		}
	}
	if ref == nil {
		writeError(w, http.StatusNotFound, "chunk not found")
		return
	}
	body, size, err := s.objects.OpenChunkRaw(r.Context(), ref.Key)
	if err != nil {
		if objstore.IsNotFound(err) {
			writeError(w, http.StatusNotFound, "chunk not found")
			return
		}
		s.internalError(w, err)
		return
	}
	defer body.Close()
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Content-Encoding", "gzip")
	w.Header().Set("Content-Length", strconv.FormatInt(size, 10))
	w.Header().Set("Cache-Control", "private, max-age=3600")
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, body)
}
