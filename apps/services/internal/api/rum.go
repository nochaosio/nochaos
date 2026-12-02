package api

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/envs"
	"github.com/nochaosio/nochaos/apps/services/internal/rumstore"
)

// Real user monitoring and session replay (docs/rum.md): the session
// search, the replay stream, public links and the Web Vitals statistics,
// all over the index the rum-collector writes.

// rumWindow turns ?range=&env=&attr.<k>= into a statistics window, bounded
// by the plan's sessions retention like every other range in the API.
func (s *Server) rumWindow(r *http.Request, sess Session) (rumstore.Window, error) {
	key, d, err := s.parseRange(r, sess.TenantID)
	if err != nil {
		return rumstore.Window{}, err
	}
	_ = key
	envList, err := envs.Parse(r.URL.Query().Get("env"))
	if err != nil {
		return rumstore.Window{}, err
	}
	now := time.Now().UTC()
	w := rumstore.Window{TenantID: sess.TenantID, Environments: envList, From: now.Add(-d), To: now, Attributes: attrParams(r),
		IncludeBots: r.URL.Query().Get("bots") == "include"}
	return w, nil
}

// attrParams reads the attr.<key>=<value> pairs, spelled the same way the
// session list spells them so one filter state serialises identically.
func attrParams(r *http.Request) map[string]string {
	var attrs map[string]string
	for key, values := range r.URL.Query() {
		name := strings.TrimPrefix(key, "attr.")
		if name == key || name == "" || len(values) == 0 || values[0] == "" {
			continue
		}
		if attrs == nil {
			attrs = map[string]string{}
		}
		attrs[name] = values[0]
	}
	return attrs
}

func (s *Server) rumOverview(w http.ResponseWriter, r *http.Request, sess Session) {
	win, err := s.rumWindow(r, sess)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	ov, err := s.rum.Overview(r.Context(), win)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, ov)
}

func (s *Server) rumVitals(w http.ResponseWriter, r *http.Request, sess Session) {
	win, err := s.rumWindow(r, sess)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	v, err := s.rum.Vitals(r.Context(), win)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *Server) rumPages(w http.ResponseWriter, r *http.Request, sess Session) {
	win, err := s.rumWindow(r, sess)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	rows, err := s.rum.Pages(r.Context(), win, limit)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"pages": rows})
}

func (s *Server) rumTop(w http.ResponseWriter, r *http.Request, sess Session) {
	win, err := s.rumWindow(r, sess)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	dim := r.URL.Query().Get("dimension")
	rows, err := s.rum.Top(r.Context(), win, dim, limit)
	if err != nil {
		if strings.Contains(err.Error(), "unknown dimension") {
			writeError(w, http.StatusBadRequest, "dimension must be one of browser, os, device_type, country, url, user")
			return
		}
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"dimension": dim, "rows": rows})
}

func (s *Server) rumAttributes(w http.ResponseWriter, r *http.Request, sess Session) {
	win, err := s.rumWindow(r, sess)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	facets, err := s.rum.Attributes(r.Context(), win)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"attributes": facets})
}
