package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// Module notebooks: an investigation written as it happens, text (a small
// markdown) between live queries over metrics, logs and events (Datadog and
// New Relic notebooks, Dynatrace notebooks). The query cells are dashboard
// panels, run the same way, over the notebook's own time range.

const (
	maxNotebooks = 500
	maxCells     = 50
)

// Cell is one block of a notebook.
type Cell struct {
	ID     string `json:"id"`
	Kind   string `json:"kind"` // markdown | query
	Text   string `json:"text,omitempty"`
	Title  string `json:"title,omitempty"`
	Source string `json:"source,omitempty"`
	Query  string `json:"query,omitempty"`
	Viz    string `json:"viz,omitempty"`
	Unit   string `json:"unit,omitempty"`
	Legend string `json:"legend,omitempty"`
}

// Notebook is what the API stores and answers.
type Notebook struct {
	ID        string    `json:"id"`
	Title     string    `json:"title"`
	Cells     []Cell    `json:"cells"`
	Range     string    `json:"range"`
	CreatedBy string    `json:"created_by"`
	UpdatedAt time.Time `json:"updated_at"`
}

func (n *Notebook) validate(set featureSet) error {
	n.Title = strings.TrimSpace(n.Title)
	if n.Title == "" || len(n.Title) > 200 {
		return errors.New("title is required (at most 200 characters)")
	}
	if n.Range == "" {
		n.Range = "1h"
	}
	if _, ok := ranges[n.Range]; !ok {
		return errors.New("range must be one of 15m, 1h, 6h, 24h, 3d, 7d, 15d, 30d")
	}
	if len(n.Cells) > maxCells {
		return fmt.Errorf("at most %d cells per notebook", maxCells)
	}
	if n.Cells == nil {
		n.Cells = []Cell{}
	}
	seen := map[string]bool{}
	for i := range n.Cells {
		c := &n.Cells[i]
		if c.ID == "" || seen[c.ID] || len(c.ID) > 40 {
			c.ID = randomHex(6)
		}
		seen[c.ID] = true
		switch c.Kind {
		case "markdown":
			if len(c.Text) > 20000 {
				return fmt.Errorf("cell %d: text is longer than 20000 characters", i+1)
			}
			c.Title, c.Source, c.Query, c.Viz, c.Unit, c.Legend = "", "", "", "", "", ""
		case "query":
			c.Text = ""
			// A query cell is a panel: the same rules apply.
			p := Panel{ID: c.ID, Title: c.Title, Source: c.Source, Query: c.Query, Viz: c.Viz, Unit: c.Unit, Legend: c.Legend}
			d := Dashboard{Title: "notebook", Panels: []Panel{p}}
			if err := d.validate(set); err != nil {
				return fmt.Errorf("cell %d: %w", i+1, err)
			}
			p = d.Panels[0]
			c.Title, c.Viz, c.Query = p.Title, p.Viz, p.Query
		default:
			return fmt.Errorf("cell %d: kind must be markdown or query", i+1)
		}
	}
	return nil
}

const notebookCols = `id, title, cells, time_range, created_by, updated_at`

func scanNotebook(row pgx.Row) (Notebook, error) {
	var n Notebook
	var raw []byte
	err := row.Scan(&n.ID, &n.Title, &raw, &n.Range, &n.CreatedBy, &n.UpdatedAt)
	if err == nil {
		err = json.Unmarshal(raw, &n.Cells)
	}
	if n.Cells == nil {
		n.Cells = []Cell{}
	}
	return n, err
}

func (s *Server) notebooksList(w http.ResponseWriter, r *http.Request, sess Session) {
	q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	rows, err := s.store.DB.Query(r.Context(), `SELECT `+notebookCols+` FROM notebooks WHERE tenant_id = $1 ORDER BY updated_at DESC`, sess.TenantID)
	if err != nil {
		s.internalError(w, err)
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		n, err := scanNotebook(rows)
		if err != nil {
			s.internalError(w, err)
			return
		}
		text := n.Title
		queries := 0
		for _, c := range n.Cells {
			text += " " + c.Text + " " + c.Title
			if c.Kind == "query" {
				queries++
			}
		}
		if q != "" && !strings.Contains(strings.ToLower(text), q) {
			continue
		}
		out = append(out, map[string]any{"id": n.ID, "title": n.Title, "cells": len(n.Cells), "queries": queries, "range": n.Range,
			"created_by": n.CreatedBy, "updated_at": n.UpdatedAt})
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) notebookGet(w http.ResponseWriter, r *http.Request, sess Session) {
	n, err := scanNotebook(s.store.DB.QueryRow(r.Context(), `SELECT `+notebookCols+` FROM notebooks WHERE tenant_id = $1 AND id = $2`, sess.TenantID, r.PathValue("id")))
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "notebook not found")
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, n)
}

func (s *Server) notebookCreate(w http.ResponseWriter, r *http.Request, sess Session) {
	var n Notebook
	if err := readJSON(r, &n); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := n.validate(s.modules(r.Context(), sess)); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	cells, _ := json.Marshal(n.Cells)
	n.ID = randomHex(8)
	tag, err := s.store.DB.Exec(r.Context(), `INSERT INTO notebooks (id, tenant_id, title, cells, time_range, created_by)
		SELECT $1, $2, $3, $4, $5, $6 WHERE (SELECT count(*) FROM notebooks WHERE tenant_id = $2) < $7`,
		n.ID, sess.TenantID, n.Title, cells, n.Range, sess.Username, maxNotebooks)
	if err != nil {
		s.internalError(w, err)
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusConflict, fmt.Sprintf("at most %d notebooks per account", maxNotebooks))
		return
	}
	r.SetPathValue("id", n.ID)
	w.WriteHeader(http.StatusCreated)
	s.notebookGet(w, r, sess)
}

func (s *Server) notebookUpdate(w http.ResponseWriter, r *http.Request, sess Session) {
	var n Notebook
	if err := readJSON(r, &n); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := n.validate(s.modules(r.Context(), sess)); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	cells, _ := json.Marshal(n.Cells)
	tag, err := s.store.DB.Exec(r.Context(), `UPDATE notebooks SET title = $3, cells = $4, time_range = $5, updated_at = now()
		WHERE tenant_id = $1 AND id = $2`, sess.TenantID, r.PathValue("id"), n.Title, cells, n.Range)
	if err != nil {
		s.internalError(w, err)
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusNotFound, "notebook not found")
		return
	}
	s.notebookGet(w, r, sess)
}

func (s *Server) notebookDelete(w http.ResponseWriter, r *http.Request, sess Session) {
	tag, err := s.store.DB.Exec(r.Context(), `DELETE FROM notebooks WHERE tenant_id = $1 AND id = $2`, sess.TenantID, r.PathValue("id"))
	if err != nil {
		s.internalError(w, err)
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusNotFound, "notebook not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) notebooksRoutes(rt routes) {
	rt.authed("GET /api/notebooks", s.notebooksList)
	rt.authed("POST /api/notebooks", s.notebookCreate)
	rt.authed("GET /api/notebooks/{id}", s.notebookGet)
	rt.authed("PUT /api/notebooks/{id}", s.notebookUpdate)
	rt.authed("DELETE /api/notebooks/{id}", s.notebookDelete)
}
