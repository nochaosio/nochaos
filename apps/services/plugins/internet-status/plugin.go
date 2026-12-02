// Package internetstatus is the nochaos plugin behind the globe of the top
// bar: the official status of the services most teams depend on (clouds,
// CDNs, code hosting, AI APIs, chat), so an on-call engineer sees at a
// glance whether "it is us or it is them".
//
// It reads each provider's public status feed on a fixed list of URLs and
// keeps the latest result and a day of history in memory. It stores nothing
// and holds no account data.
package internetstatus

import (
	"context"
	_ "embed"
	"encoding/json"
	"net/http"
	"time"

	"github.com/nochaosio/nochaos/apps/services/pkg/sdk/manifest"
	"github.com/nochaosio/nochaos/apps/services/pkg/sdk/plugin"
)

//go:embed plugin.yaml
var manifestYAML []byte

// Plugin implements plugin.Plugin.
type Plugin struct {
	m manifest.Manifest
	w *Watcher
}

// New is the plugin, ready to register on a platform.
func New() *Plugin {
	m, err := manifest.Parse(manifestYAML)
	if err != nil {
		panic("internet-status: " + err.Error()) // a broken manifest is a build-time bug
	}
	w := NewWatcher()
	w.Every = m.Jobs[0].Interval()
	return &Plugin{m: m, w: w}
}

func (p *Plugin) Manifest() manifest.Manifest { return p.m }

func (p *Plugin) Start(_ context.Context, h plugin.Host) error {
	h.Handle("GET", "/api/internet-status", p.status)
	h.Every("poll", func(ctx context.Context) error {
		p.w.Poll(ctx)
		return nil
	})
	return nil
}

func (p *Plugin) Stop(context.Context) error { return nil }

// response of GET /api/internet-status.
type response struct {
	CheckedAt    time.Time      `json:"checked_at"`
	AgeSeconds   *float64       `json:"age_seconds"`
	EverySeconds int            `json:"every_seconds"`
	Worst        string         `json:"worst"`
	Counts       map[string]int `json:"counts"`
	Providers    []Result       `json:"providers"`
}

// status answers every provider's latest result. The day of history is
// large, so it only comes with ?history=1 (the modal asks for it; the top
// bar, which polls every minute, does not).
func (p *Plugin) status(w http.ResponseWriter, r *http.Request, _ plugin.Session) {
	list, at := p.w.Snapshot()
	if r.URL.Query().Get("history") != "1" {
		for i := range list {
			list[i].History = nil
		}
	}
	out := response{CheckedAt: at, EverySeconds: int(p.w.Every.Seconds()), Worst: Operational, Counts: map[string]int{}, Providers: list}
	for _, x := range list {
		out.Counts[x.Status]++
		if x.Status != Unknown && Worse(x.Status, out.Worst) {
			out.Worst = x.Status
		}
	}
	if !at.IsZero() {
		age := time.Since(at).Seconds()
		out.AgeSeconds = &age
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(out)
}
