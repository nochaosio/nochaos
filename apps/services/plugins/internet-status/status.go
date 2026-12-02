// The feeds: which services are watched, how each one's official status
// feed is read and judged, and the watcher that keeps the latest result and
// a day of history in memory.
//
// Nothing here is tenant data: one watcher per platform process, shared by
// every account. The URLs are constants (no user input reaches a request).
package internetstatus

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf16"
)

// Status of a provider, worst last.
const (
	Operational = "operational"
	Degraded    = "degraded"
	Partial     = "partial_outage"
	Major       = "major_outage"
	Unknown     = "unknown"
)

var rank = map[string]int{Operational: 0, Unknown: 1, Degraded: 2, Partial: 3, Major: 4}

// Worse tells whether a is worse than b.
func Worse(a, b string) bool { return rank[a] > rank[b] }

// Kinds of feed.
const (
	KindStatuspage = "statuspage"
	KindAWS        = "aws"
	KindGCP        = "gcp"
	KindAzure      = "azure"
	KindSlack      = "slack"
	KindGitLab     = "gitlab"
)

// Provider is one watched service.
type Provider struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Category string `json:"category"`
	Page     string `json:"page"` // the human status page
	Kind     string `json:"-"`
	Feed     string `json:"-"`
}

// Providers watched, by category. Statuspage feeds are Page + /api/v2/summary.json.
var Providers = func() []Provider {
	sp := func(id, name, cat, page string) Provider {
		return Provider{ID: id, Name: name, Category: cat, Page: page, Kind: KindStatuspage, Feed: page + "/api/v2/summary.json"}
	}
	return []Provider{
		{ID: "aws", Name: "AWS", Category: "Cloud", Page: "https://health.aws.amazon.com/health/status", Kind: KindAWS, Feed: "https://health.aws.amazon.com/public/currentevents"},
		{ID: "gcp", Name: "Google Cloud", Category: "Cloud", Page: "https://status.cloud.google.com", Kind: KindGCP, Feed: "https://status.cloud.google.com/incidents.json"},
		{ID: "azure", Name: "Microsoft Azure", Category: "Cloud", Page: "https://azure.status.microsoft/en-us/status/", Kind: KindAzure, Feed: "https://azure.status.microsoft/en-us/status/feed/"},
		sp("digitalocean", "DigitalOcean", "Cloud", "https://status.digitalocean.com"),
		sp("mongodb", "MongoDB Atlas", "Cloud", "https://status.mongodb.com"),
		sp("supabase", "Supabase", "Cloud", "https://status.supabase.com"),
		sp("hashicorp", "HashiCorp", "Cloud", "https://status.hashicorp.com"),
		sp("cloudflare", "Cloudflare", "CDN and hosting", "https://www.cloudflarestatus.com"),
		sp("vercel", "Vercel", "CDN and hosting", "https://www.vercel-status.com"),
		sp("netlify", "Netlify", "CDN and hosting", "https://www.netlifystatus.com"),
		sp("github", "GitHub", "Developer tools", "https://www.githubstatus.com"),
		{ID: "gitlab", Name: "GitLab", Category: "Developer tools", Page: "https://status.gitlab.com", Kind: KindGitLab, Feed: "https://status.gitlab.com/1.0/status/5b36dc6502d06804c08349f7"},
		sp("npm", "npm", "Developer tools", "https://status.npmjs.org"),
		sp("docker", "Docker Hub", "Developer tools", "https://www.dockerstatus.com"),
		sp("atlassian", "Atlassian (Jira, Confluence)", "Developer tools", "https://status.atlassian.com"),
		sp("linear", "Linear", "Developer tools", "https://linearstatus.com"),
		sp("sentry", "Sentry", "Developer tools", "https://status.sentry.io"),
		sp("figma", "Figma", "Developer tools", "https://status.figma.com"),
		sp("openai", "OpenAI", "AI", "https://status.openai.com"),
		sp("anthropic", "Anthropic (Claude)", "AI", "https://status.claude.com"),
		{ID: "slack", Name: "Slack", Category: "Communication", Page: "https://slack-status.com", Kind: KindSlack, Feed: "https://slack-status.com/api/v2.0.0/current"},
		sp("discord", "Discord", "Communication", "https://discordstatus.com"),
		sp("zoom", "Zoom", "Communication", "https://www.zoomstatus.com"),
		sp("twilio", "Twilio", "Communication", "https://status.twilio.com"),
		sp("notion", "Notion", "Productivity", "https://www.notion-status.com"),
		sp("dropbox", "Dropbox", "Productivity", "https://status.dropbox.com"),
		sp("shopify", "Shopify", "Commerce and social", "https://www.shopifystatus.com"),
		sp("reddit", "Reddit", "Commerce and social", "https://www.redditstatus.com"),
	}
}()

// Incident is one ongoing problem a provider reports.
type Incident struct {
	Title   string    `json:"title"`
	Impact  string    `json:"impact"`
	URL     string    `json:"url,omitempty"`
	Started time.Time `json:"started,omitempty"`
}

// Result of one check.
type Result struct {
	Provider
	Status    string     `json:"status"`
	Summary   string     `json:"summary"`
	Incidents []Incident `json:"incidents"`
	CheckedAt time.Time  `json:"checked_at"`
	LatencyMS int64      `json:"latency_ms"`
	Error     string     `json:"error,omitempty"`
	// History: the status at each check of the last day, oldest first.
	History []Point `json:"history"`
}

// Point is one past check.
type Point struct {
	At     time.Time `json:"at"`
	Status string    `json:"status"`
}

const maxBody = 6 << 20

// fetch reads a feed with a timeout and a size limit.
func fetch(ctx context.Context, c *http.Client, url string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "nochaos-internet-status/1.0")
	req.Header.Set("Accept", "application/json, application/rss+xml, */*")
	resp, err := c.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("status feed answered HTTP %d", resp.StatusCode)
	}
	return io.ReadAll(io.LimitReader(resp.Body, maxBody))
}

// Check reads one provider's feed and judges it.
func Check(ctx context.Context, c *http.Client, p Provider, now time.Time) Result {
	r := Result{Provider: p, Status: Unknown, Incidents: []Incident{}, CheckedAt: now}
	start := time.Now()
	body, err := fetch(ctx, c, p.Feed)
	r.LatencyMS = time.Since(start).Milliseconds()
	if err != nil {
		r.Error = err.Error()
		r.Summary = "the status feed did not answer"
		return r
	}
	switch p.Kind {
	case KindStatuspage:
		err = parseStatuspage(body, &r)
	case KindAWS:
		err = parseAWS(body, &r)
	case KindGCP:
		err = parseGCP(body, &r)
	case KindAzure:
		err = parseAzure(body, &r)
	case KindSlack:
		err = parseSlack(body, &r)
	case KindGitLab:
		err = parseGitLab(body, &r)
	default:
		err = errors.New("unknown feed kind")
	}
	if err != nil {
		r.Status, r.Error, r.Summary = Unknown, err.Error(), "the status feed could not be read"
	}
	return r
}

func parseStatuspage(body []byte, r *Result) error {
	var s struct {
		Status struct {
			Indicator   string `json:"indicator"`
			Description string `json:"description"`
		} `json:"status"`
		Incidents []struct {
			Name      string    `json:"name"`
			Impact    string    `json:"impact"`
			Shortlink string    `json:"shortlink"`
			StartedAt time.Time `json:"started_at"`
			Status    string    `json:"status"`
		} `json:"incidents"`
	}
	if err := json.Unmarshal(body, &s); err != nil {
		return err
	}
	switch s.Status.Indicator {
	case "none":
		r.Status = Operational
	case "minor", "maintenance":
		r.Status = Degraded
	case "major":
		r.Status = Partial
	case "critical":
		r.Status = Major
	default:
		return fmt.Errorf("unknown indicator %q", s.Status.Indicator)
	}
	r.Summary = s.Status.Description
	for _, i := range s.Incidents {
		if i.Status == "resolved" || i.Status == "postmortem" {
			continue
		}
		r.Incidents = append(r.Incidents, Incident{Title: i.Name, Impact: i.Impact, URL: i.Shortlink, Started: i.StartedAt})
	}
	return nil
}

// AWS Health serves UTF-16 JSON: current events, status 3 = disruption,
// 2 = degradation, 1 = informational.
func parseAWS(body []byte, r *Result) error {
	txt := decodeUTF16(body)
	var events []struct {
		Date        string `json:"date"`
		Status      string `json:"status"`
		ServiceName string `json:"service_name"`
		RegionName  string `json:"region_name"`
		Summary     string `json:"summary"`
	}
	if err := json.Unmarshal([]byte(txt), &events); err != nil {
		return err
	}
	r.Status, r.Summary = Operational, "No current events"
	for _, e := range events {
		st, impact := Degraded, "minor"
		switch e.Status {
		case "3":
			st, impact = Partial, "major"
		case "1":
			st, impact = Operational, "none"
		}
		if Worse(st, r.Status) {
			r.Status = st
		}
		var started time.Time
		var sec int64
		if _, err := fmt.Sscan(e.Date, &sec); err == nil {
			started = time.Unix(sec, 0).UTC()
		}
		r.Incidents = append(r.Incidents, Incident{Title: strings.TrimSpace(e.ServiceName + " (" + e.RegionName + "): " + e.Summary), Impact: impact, URL: r.Page, Started: started})
	}
	if n := len(r.Incidents); n > 0 {
		r.Summary = fmt.Sprintf("%d current %s", n, plural(n, "event", "events"))
	}
	return nil
}

func decodeUTF16(b []byte) string {
	if len(b) >= 2 && ((b[0] == 0xff && b[1] == 0xfe) || (b[0] == 0xfe && b[1] == 0xff) || b[1] == 0) {
		big := len(b) >= 2 && b[0] == 0xfe && b[1] == 0xff
		if len(b) >= 2 && (b[0] == 0xff || b[0] == 0xfe) {
			b = b[2:]
		}
		u := make([]uint16, 0, len(b)/2)
		for i := 0; i+1 < len(b); i += 2 {
			if big {
				u = append(u, uint16(b[i])<<8|uint16(b[i+1]))
			} else {
				u = append(u, uint16(b[i])|uint16(b[i+1])<<8)
			}
		}
		return string(utf16.Decode(u))
	}
	return string(b)
}

// Google Cloud: incidents without an end are ongoing; severity high = major.
func parseGCP(body []byte, r *Result) error {
	var list []struct {
		ExternalDesc string    `json:"external_desc"`
		Begin        time.Time `json:"begin"`
		End          *string   `json:"end"`
		Severity     string    `json:"severity"`
		URI          string    `json:"uri"`
	}
	if err := json.Unmarshal(body, &list); err != nil {
		return err
	}
	r.Status, r.Summary = Operational, "No ongoing incidents"
	for _, i := range list {
		if i.End != nil && *i.End != "" {
			continue
		}
		st, impact := Degraded, "minor"
		if i.Severity == "high" {
			st, impact = Partial, "major"
		}
		if Worse(st, r.Status) {
			r.Status = st
		}
		url := r.Page
		if i.URI != "" {
			url = "https://status.cloud.google.com/" + strings.TrimPrefix(i.URI, "/")
		}
		r.Incidents = append(r.Incidents, Incident{Title: i.ExternalDesc, Impact: impact, URL: url, Started: i.Begin})
	}
	if n := len(r.Incidents); n > 0 {
		r.Summary = fmt.Sprintf("%d ongoing %s", n, plural(n, "incident", "incidents"))
	}
	return nil
}

// Azure: the RSS feed lists the active issues (none = healthy).
func parseAzure(body []byte, r *Result) error {
	var rss struct {
		Items []struct {
			Title   string `xml:"title"`
			Link    string `xml:"link"`
			PubDate string `xml:"pubDate"`
		} `xml:"channel>item"`
	}
	if err := xml.Unmarshal(body, &rss); err != nil {
		return err
	}
	r.Status, r.Summary = Operational, "No active issues"
	for _, it := range rss.Items {
		t, _ := time.Parse(time.RFC1123Z, it.PubDate)
		r.Incidents = append(r.Incidents, Incident{Title: it.Title, Impact: "minor", URL: it.Link, Started: t})
	}
	if n := len(r.Incidents); n > 0 {
		r.Status, r.Summary = Degraded, fmt.Sprintf("%d active %s", n, plural(n, "issue", "issues"))
	}
	return nil
}

func parseSlack(body []byte, r *Result) error {
	var s struct {
		Status          string `json:"status"`
		ActiveIncidents []struct {
			Title       string    `json:"title"`
			Type        string    `json:"type"`
			URL         string    `json:"url"`
			DateCreated time.Time `json:"date_created"`
		} `json:"active_incidents"`
	}
	if err := json.Unmarshal(body, &s); err != nil {
		return err
	}
	r.Status, r.Summary = Operational, "All systems operational"
	for _, i := range s.ActiveIncidents {
		st, impact := Degraded, "minor"
		if i.Type == "outage" {
			st, impact = Partial, "major"
		}
		if Worse(st, r.Status) {
			r.Status = st
		}
		r.Incidents = append(r.Incidents, Incident{Title: i.Title, Impact: impact, URL: i.URL, Started: i.DateCreated})
	}
	if n := len(r.Incidents); n > 0 {
		r.Summary = fmt.Sprintf("%d active %s", n, plural(n, "incident", "incidents"))
	}
	return nil
}

// GitLab (status.io): status_code 100 operational, 300 degraded, 400 partial, 500 major, 600 security.
func parseGitLab(body []byte, r *Result) error {
	var s struct {
		Result struct {
			StatusOverall struct {
				Status     string `json:"status"`
				StatusCode int    `json:"status_code"`
			} `json:"status_overall"`
		} `json:"result"`
	}
	if err := json.Unmarshal(body, &s); err != nil {
		return err
	}
	code := s.Result.StatusOverall.StatusCode
	switch {
	case code == 0:
		return errors.New("no status code")
	case code <= 200:
		r.Status = Operational
	case code < 400:
		r.Status = Degraded
	case code < 500:
		r.Status = Partial
	default:
		r.Status = Major
	}
	r.Summary = s.Result.StatusOverall.Status
	return nil
}

func plural(n int, one, many string) string {
	if n == 1 {
		return one
	}
	return many
}

// Watcher polls every provider and keeps the latest results and a day of
// history. Safe for concurrent use.
type Watcher struct {
	Client   *http.Client
	Every    time.Duration
	Keep     time.Duration
	Timeout  time.Duration
	mu       sync.RWMutex
	latest   map[string]Result
	history  map[string][]Point
	lastPoll time.Time
}

// NewWatcher keeps 24 hours of checks; Every is how often the platform
// polls (the manifest's job interval), reported to the portal.
func NewWatcher() *Watcher {
	return &Watcher{Client: &http.Client{Timeout: 15 * time.Second}, Every: 2 * time.Minute, Keep: 24 * time.Hour, Timeout: 10 * time.Second,
		latest: map[string]Result{}, history: map[string][]Point{}}
}

// Poll checks every provider once, at most 8 at a time.
func (w *Watcher) Poll(ctx context.Context) {
	now := time.Now().UTC()
	sem := make(chan struct{}, 8)
	var wg sync.WaitGroup
	results := make([]Result, len(Providers))
	for i, p := range Providers {
		wg.Add(1)
		go func(i int, p Provider) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			cctx, cancel := context.WithTimeout(ctx, w.Timeout)
			defer cancel()
			results[i] = Check(cctx, w.Client, p, now)
		}(i, p)
	}
	wg.Wait()
	w.mu.Lock()
	defer w.mu.Unlock()
	for _, r := range results {
		h := append(w.history[r.ID], Point{At: now, Status: r.Status})
		cut := now.Add(-w.Keep)
		for len(h) > 0 && h[0].At.Before(cut) {
			h = h[1:]
		}
		w.history[r.ID] = h
		w.latest[r.ID] = r
	}
	w.lastPoll = now
}

// Snapshot is every provider's latest result with its history, worst first
// then by category and name, and when the last poll ran.
func (w *Watcher) Snapshot() ([]Result, time.Time) {
	w.mu.RLock()
	defer w.mu.RUnlock()
	out := make([]Result, 0, len(Providers))
	for _, p := range Providers {
		r, ok := w.latest[p.ID]
		if !ok {
			r = Result{Provider: p, Status: Unknown, Summary: "not checked yet", Incidents: []Incident{}}
		}
		r.History = append([]Point(nil), w.history[p.ID]...)
		out = append(out, r)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if rank[out[i].Status] != rank[out[j].Status] {
			return rank[out[i].Status] > rank[out[j].Status]
		}
		return false
	})
	return out, w.lastPoll
}
