package rum

import (
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"
)

// rrweb event types (rrweb's EventType enum), named so the analysis reads
// as intent rather than as magic numbers.
const (
	EventTypeDOMContentLoaded = 0
	EventTypeLoad             = 1
	EventTypeFullSnapshot     = 2
	EventTypeIncremental      = 3
	EventTypeMeta             = 4
	EventTypeCustom           = 5
	EventTypePlugin           = 6
)

// rrweb IncrementalSource values used here.
const (
	SourceMutation         = 0
	SourceMouseInteraction = 2
)

// rrweb MouseInteractions values used here.
const (
	MouseInteractionClick    = 2
	MouseInteractionDblClick = 4
	MouseInteractionTouchEnd = 9
)

// Plugin identifiers. rrweb ships the console plugin under a versioned name
// and forks sometimes rename it, so both are matched on prefix.
const (
	PluginConsolePrefix = "rrweb/console"
	PluginNetworkPrefix = "rrweb/network"
)

// VitalsTag is the custom event tag the browser SDK uses for Core Web
// Vitals. Matched on prefix so a newer "@2" payload is still recognised.
const VitalsTag = "nochaos/web-vitals"

// NavigationTag is the custom event tag the browser SDK emits for a soft
// navigation: a single-page app changing route without a page load.
const NavigationTag = "nochaos/navigation"

// Event is a decoded rrweb event. Data stays raw JSON: the collector stores
// events byte for byte, and fully decoding every mutation would cost far
// more CPU than the few fields the analysis reads.
type Event struct {
	Type      int             `json:"type"`
	Timestamp int64           `json:"timestamp"`
	Data      json.RawMessage `json:"data,omitempty"`
}

// Batch is a validated, analysed batch of events.
type Batch struct {
	Events  []Event
	StartTS int64
	EndTS   int64
	// HasFullSnapshot reports whether the batch contains a type-2 event. The
	// first batch of a session must have one, or the replay can never start.
	HasFullSnapshot bool
}

// Analysis is everything a batch says about the session beyond the raw events.
type Analysis struct {
	Counters Counters
	Markers  []Marker
	URLs     []string
	ExitURL  string
	Viewport *Screen

	// Vitals is the worst reading of each Core Web Vital in this batch, and
	// PageViews the per-url detail behind it. Both nil when the SDK does not
	// measure them.
	Vitals    *WebVitals
	PageViews []PageView
}

// MaxMarkersPerBatch bounds how many annotations one batch may contribute.
// A broken page can emit thousands of identical console errors a second;
// keeping all of them makes every timeline unreadable.
const MaxMarkersPerBatch = 100

// ParseBatch decodes and validates a raw event array.
func ParseBatch(raw []json.RawMessage) (*Batch, error) {
	if len(raw) == 0 {
		return nil, fmt.Errorf("batch contains no events")
	}
	b := &Batch{Events: make([]Event, 0, len(raw))}
	for i, r := range raw {
		var ev Event
		if err := json.Unmarshal(r, &ev); err != nil {
			return nil, fmt.Errorf("event %d is not a valid rrweb event", i)
		}
		if ev.Timestamp <= 0 {
			return nil, fmt.Errorf("event %d has a missing or non-positive timestamp", i)
		}
		if ev.Type < 0 || ev.Type > EventTypePlugin {
			return nil, fmt.Errorf("event %d has unknown type %d", i, ev.Type)
		}
		if ev.Type == EventTypeFullSnapshot {
			b.HasFullSnapshot = true
		}
		b.Events = append(b.Events, ev)
	}
	// rrweb emits in order, but batches can be retried and merged by an SDK,
	// so sort defensively: an out-of-order stream makes the Replayer stall.
	sort.SliceStable(b.Events, func(i, j int) bool { return b.Events[i].Timestamp < b.Events[j].Timestamp })
	b.StartTS = b.Events[0].Timestamp
	b.EndTS = b.Events[len(b.Events)-1].Timestamp
	return b, nil
}

// FirstPage returns the viewport and url of the first meta event, what a
// new session needs before its full analysis runs.
func (b *Batch) FirstPage() (viewport *Screen, url string) {
	for _, ev := range b.Events {
		if ev.Type != EventTypeMeta {
			continue
		}
		var d metaData
		if err := json.Unmarshal(ev.Data, &d); err != nil {
			continue
		}
		if d.Width > 0 && d.Height > 0 {
			viewport = &Screen{Width: d.Width, Height: d.Height}
		}
		return viewport, SanitizeURL(d.Href)
	}
	return nil, ""
}

// Analyse derives counters, markers, urls and vitals from a batch. Marker
// offsets are relative to startedAtMs so a UI can seek with them directly.
func (b *Batch) Analyse(startedAtMs int64) *Analysis {
	a := &Analysis{}
	clicks := make([]clickSample, 0, 16)
	mutations := make([]int64, 0, 32)
	for _, ev := range b.Events {
		offset := ev.Timestamp - startedAtMs
		if offset < 0 {
			offset = 0
		}
		switch ev.Type {
		case EventTypeMeta:
			a.applyMeta(ev, offset)
		case EventTypeIncremental:
			a.applyIncremental(ev, offset, &clicks, &mutations)
		case EventTypeCustom:
			a.applyCustom(ev, offset)
		case EventTypePlugin:
			a.applyPlugin(ev, offset)
		}
	}
	a.detectRageClicks(clicks)
	a.detectDeadClicks(clicks, mutations)
	a.Counters.InactivityMs = b.inactivity()
	sort.SliceStable(a.Markers, func(i, j int) bool { return a.Markers[i].T < a.Markers[j].T })
	if len(a.Markers) > MaxMarkersPerBatch {
		a.Markers = a.Markers[:MaxMarkersPerBatch]
	}
	return a
}

type metaData struct {
	Href   string `json:"href"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
}

func (a *Analysis) applyMeta(ev Event, offset int64) {
	var d metaData
	if err := json.Unmarshal(ev.Data, &d); err != nil {
		return
	}
	if d.Width > 0 && d.Height > 0 && a.Viewport == nil {
		a.Viewport = &Screen{Width: d.Width, Height: d.Height}
	}
	if d.Href == "" {
		return
	}
	clean := SanitizeURL(d.Href)
	a.URLs = appendUnique(a.URLs, clean)
	a.ExitURL = clean
	a.Counters.Navigations++
	a.Markers = append(a.Markers, Marker{T: offset, Type: MarkerNavigation, Label: ShortenURL(clean)})
}

type incrementalData struct {
	Source int     `json:"source"`
	Type   *int    `json:"type"` // MouseInteractions kind
	X      float64 `json:"x"`
	Y      float64 `json:"y"`
	ID     int     `json:"id"`
}

type clickSample struct {
	t    int64
	x, y float64
	id   int
}

func (a *Analysis) applyIncremental(ev Event, offset int64, clicks *[]clickSample, mutations *[]int64) {
	var d incrementalData
	if err := json.Unmarshal(ev.Data, &d); err != nil {
		return
	}
	// Mutation timestamps decide whether a click is "dead": a click that
	// changes nothing on the page is a click the user believes failed.
	if d.Source == SourceMutation {
		*mutations = append(*mutations, offset)
		return
	}
	if d.Source != SourceMouseInteraction || d.Type == nil {
		return
	}
	switch *d.Type {
	case MouseInteractionClick, MouseInteractionDblClick, MouseInteractionTouchEnd:
		a.Counters.Clicks++
		*clicks = append(*clicks, clickSample{t: offset, x: d.X, y: d.Y, id: d.ID})
	}
}

type customData struct {
	Tag     string          `json:"tag"`
	Payload json.RawMessage `json:"payload"`
}

// vitalsPayload mirrors the SDK's web-vitals payload. The client's own
// rating is deliberately not decoded: the server re-derives it.
type vitalsPayload struct {
	URL     string `json:"url"`
	Final   bool   `json:"final"`
	Metrics []struct {
		Name  string  `json:"name"`
		Value float64 `json:"value"`
	} `json:"metrics"`
	Navigation *struct {
		Type               string  `json:"type"`
		TTFBMs             float64 `json:"ttfb_ms"`
		DomContentLoadedMs float64 `json:"dom_content_loaded_ms"`
		LoadMs             float64 `json:"load_ms"`
		TransferBytes      int64   `json:"transfer_bytes"`
	} `json:"navigation"`
}

// maxVitalMs rejects absurd readings. A browser suspended and resumed can
// report a "load time" of hours, and one such sample poisons every
// percentile it lands in.
const maxVitalMs = 10 * 60 * 1000

// maxCLS rejects a forged layout shift score. Real pages stay far below
// it (0.25 is already "poor"); a single CLS of 50 would top every table.
const maxCLS = 10

func (a *Analysis) applyCustom(ev Event, offset int64) {
	var d customData
	if err := json.Unmarshal(ev.Data, &d); err != nil {
		return
	}
	if strings.HasPrefix(d.Tag, NavigationTag) {
		a.applySoftNavigation(ev, d.Payload, offset)
		return
	}
	if !strings.HasPrefix(d.Tag, VitalsTag) {
		return
	}
	var p vitalsPayload
	if err := json.Unmarshal(d.Payload, &p); err != nil {
		return
	}
	page := PageView{URL: SanitizeURL(p.URL), StartedAt: time.UnixMilli(ev.Timestamp).UTC()}
	measured := false
	for _, m := range p.Metrics {
		value := m.Value
		if value < 0 || math.IsNaN(value) || math.IsInf(value, 0) {
			continue
		}
		// CLS is a unitless score with its own ceiling.
		if (m.Name == "CLS" && value > maxCLS) || (m.Name != "CLS" && value > maxVitalMs) {
			continue
		}
		v := value
		switch m.Name {
		case "LCP":
			page.Vitals.LCPMs = &v
		case "CLS":
			page.Vitals.CLS = &v
		case "INP":
			page.Vitals.INPMs = &v
		case "FCP":
			page.Vitals.FCPMs = &v
		case "TTFB":
			page.Vitals.TTFBMs = &v
		default:
			continue // an unknown metric from a newer SDK
		}
		measured = true
		if RateVital(m.Name, value) == RatingPoor {
			a.Markers = append(a.Markers, Marker{
				T: offset, Type: MarkerSlowPage, Level: "warning",
				Label: fmt.Sprintf("%s %s", m.Name, formatVital(m.Name, value)),
			})
		}
	}
	if n := p.Navigation; n != nil {
		page.NavigationType = Truncate(n.Type, 32)
		page.TransferBytes = n.TransferBytes
		page.TTFBMs = clampVital(n.TTFBMs)
		page.DomContentLoadedMs = clampVital(n.DomContentLoadedMs)
		page.LoadMs = clampVital(n.LoadMs)
		measured = measured || page.LoadMs != nil
	}
	if !measured {
		return
	}
	if a.Vitals == nil {
		a.Vitals = &WebVitals{}
	}
	a.Vitals.Merge(&page.Vitals)
	a.PageViews = append(a.PageViews, page)
}

// applySoftNavigation records a client-side route change like a page load:
// a navigation, its url and a page view of its own. The page view carries
// no load metrics; the vitals measured on the route arrive in later reports.
func (a *Analysis) applySoftNavigation(ev Event, payload json.RawMessage, offset int64) {
	var p struct {
		URL string `json:"url"`
	}
	if err := json.Unmarshal(payload, &p); err != nil {
		return
	}
	clean := SanitizeURL(p.URL)
	if clean == "" {
		return
	}
	a.URLs = appendUnique(a.URLs, clean)
	a.ExitURL = clean
	a.Counters.Navigations++
	a.Markers = append(a.Markers, Marker{T: offset, Type: MarkerNavigation, Label: ShortenURL(clean)})
	a.PageViews = append(a.PageViews, PageView{URL: clean, StartedAt: time.UnixMilli(ev.Timestamp).UTC()})
}

func clampVital(v float64) *float64 {
	if v <= 0 || v > maxVitalMs || math.IsNaN(v) {
		return nil
	}
	return &v
}

// formatVital renders a reading for a marker label: CLS is a score, the
// rest are durations an operator reads in seconds.
func formatVital(name string, value float64) string {
	if name == "CLS" {
		return strconv.FormatFloat(value, 'f', 3, 64)
	}
	return fmt.Sprintf("%.2fs", value/1000)
}

type pluginData struct {
	Plugin  string          `json:"plugin"`
	Payload json.RawMessage `json:"payload"`
}

type consolePayload struct {
	Level   string            `json:"level"`
	Payload []json.RawMessage `json:"payload"`
	// Uncaught marks the console copy of an uncaught error: the SDK reports
	// the error itself as a marker, so this copy must not count it again.
	Uncaught bool `json:"uncaught"`
}

type networkPayload struct {
	Requests []struct {
		Method     string `json:"method"`
		URL        string `json:"url"`
		Status     int    `json:"status"`
		RequestURL string `json:"request_url"`
	} `json:"requests"`
}

func (a *Analysis) applyPlugin(ev Event, offset int64) {
	var d pluginData
	if err := json.Unmarshal(ev.Data, &d); err != nil {
		return
	}
	switch {
	case strings.HasPrefix(d.Plugin, PluginConsolePrefix):
		var p consolePayload
		if err := json.Unmarshal(d.Payload, &p); err != nil || !isErrorLevel(p.Level) || p.Uncaught {
			return
		}
		a.Counters.ConsoleErrors++
		a.Counters.Errors++
		a.Markers = append(a.Markers, Marker{
			T: offset, Type: MarkerConsoleError, Level: strings.ToLower(p.Level),
			Label: Truncate(consoleText(p.Payload), 200),
		})
	case strings.HasPrefix(d.Plugin, PluginNetworkPrefix):
		var p networkPayload
		if err := json.Unmarshal(d.Payload, &p); err != nil {
			return
		}
		for _, req := range p.Requests {
			// 0 means the request never completed (blocked, aborted, DNS
			// failure): a failure the operator wants to see, not a missing value.
			if req.Status < 400 && req.Status != 0 {
				continue
			}
			u := req.URL
			if u == "" {
				u = req.RequestURL
			}
			a.Counters.NetworkErrors++
			a.Counters.Errors++
			a.Markers = append(a.Markers, Marker{
				T: offset, Type: MarkerNetworkError, Level: "error",
				Label: fmt.Sprintf("%d %s %s", req.Status, strings.ToUpper(req.Method), requestLabel(SanitizeURL(u))),
			})
		}
	}
}

// consoleText joins a console payload into one readable line. rrweb's
// console plugin JSON-encodes every argument before the event is encoded,
// so a string argument arrives encoded twice: both levels are undone.
func consoleText(parts []json.RawMessage) string {
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		var s string
		if err := json.Unmarshal(p, &s); err != nil {
			out = append(out, string(p))
			continue
		}
		var inner string
		if len(s) >= 2 && s[0] == '"' && s[len(s)-1] == '"' && json.Unmarshal([]byte(s), &inner) == nil {
			s = inner
		}
		out = append(out, s)
	}
	return strings.Join(out, " ")
}

func isErrorLevel(level string) bool {
	switch strings.ToLower(level) {
	case "error", "assert", "fatal":
		return true
	}
	return false
}

// Rage click thresholds: three clicks inside one second within a small
// radius is the industry signal, and what a user perceives as "I clicked
// and nothing happened".
const (
	rageClickCount    = 3
	rageClickWindowMs = 1000
	rageClickRadiusPx = 30.0
)

// detectRageClicks finds bursts of repeated clicks on the same spot. One
// marker per burst: a ten-click tantrum must not produce eight markers.
func (a *Analysis) detectRageClicks(clicks []clickSample) {
	if len(clicks) < rageClickCount {
		return
	}
	sort.SliceStable(clicks, func(i, j int) bool { return clicks[i].t < clicks[j].t })
	i := 0
	for i <= len(clicks)-rageClickCount {
		j := i
		for j+1 < len(clicks) && clicks[j+1].t-clicks[i].t <= rageClickWindowMs && within(clicks[i], clicks[j+1], rageClickRadiusPx) {
			j++
		}
		if j-i+1 >= rageClickCount {
			a.Counters.RageClicks++
			a.Markers = append(a.Markers, Marker{T: clicks[i].t, Type: MarkerRageClick, Level: "warning", Label: fmt.Sprintf("%d rapid clicks", j-i+1)})
			i = j + 1
			continue
		}
		i++
	}
}

// deadClickWindowMs is how long a click gets to produce a visible effect.
// 3 s is generous on purpose: a click that fires a request and re-renders
// on the response still counts as alive, so the signal means "nothing
// happened at all", not "the app was slow".
const deadClickWindowMs = 3000

// detectDeadClicks finds clicks that changed nothing on the page. Clicks in
// the trailing window of the batch are skipped: the mutation they caused
// may simply be in the next batch.
func (a *Analysis) detectDeadClicks(clicks []clickSample, mutations []int64) {
	if len(clicks) == 0 {
		return
	}
	sort.SliceStable(clicks, func(i, j int) bool { return clicks[i].t < clicks[j].t })
	sort.Slice(mutations, func(i, j int) bool { return mutations[i] < mutations[j] })
	cutoff := clicks[len(clicks)-1].t
	if len(mutations) > 0 && mutations[len(mutations)-1] > cutoff {
		cutoff = mutations[len(mutations)-1]
	}
	cutoff -= deadClickWindowMs
	next := 0
	for _, click := range clicks {
		if click.t > cutoff {
			break
		}
		for next < len(mutations) && mutations[next] <= click.t {
			next++
		}
		if next < len(mutations) && mutations[next]-click.t <= deadClickWindowMs {
			continue // something changed; the click was alive
		}
		a.Counters.DeadClicks++
		a.Markers = append(a.Markers, Marker{T: click.t, Type: MarkerDeadClick, Level: "warning", Label: "Click with no visible effect"})
	}
}

func within(a, b clickSample, radius float64) bool {
	// The same DOM node is the strongest signal; geometry is the fallback
	// when the recorder attached no id (touch events on some browsers).
	if a.id != 0 && a.id == b.id {
		return true
	}
	return math.Hypot(a.x-b.x, a.y-b.y) <= radius
}

// inactivityGapMs is the pause after which a user counts as idle. rrweb
// emits nothing during idle time, so a gap in timestamps is the signal.
const inactivityGapMs = 5000

func (b *Batch) inactivity() int64 {
	var total int64
	for i := 1; i < len(b.Events); i++ {
		if gap := b.Events[i].Timestamp - b.Events[i-1].Timestamp; gap > inactivityGapMs {
			total += gap
		}
	}
	return total
}

// MergeClientMarkers folds client-supplied markers into the analysis. They
// are advisory and come from an untrusted page, so they are clamped and
// typed defensively.
func (a *Analysis) MergeClientMarkers(in []Marker) {
	for _, m := range in {
		if len(a.Markers) >= MaxMarkersPerBatch {
			return
		}
		t := m.T
		if t < 0 {
			t = 0
		}
		mt := m.Type
		switch mt {
		case MarkerError, MarkerConsoleError, MarkerNetworkError, MarkerNavigation, MarkerRageClick, MarkerDeadClick:
		default:
			mt = MarkerCustom
		}
		if mt == MarkerError || mt == MarkerConsoleError || mt == MarkerNetworkError {
			a.Counters.Errors++
		}
		a.Markers = append(a.Markers, Marker{T: t, Type: mt, Label: Truncate(m.Label, 200), Level: Truncate(m.Level, 16)})
	}
}

// SanitizeURL strips the query string and fragment. A privacy control, not
// cosmetics: reset tokens, session ids and PII routinely live in query
// strings, and a replay tool that indexes them turns its own search box
// into a credential leak.
func SanitizeURL(raw string) string {
	if i := strings.IndexAny(raw, "?#"); i >= 0 {
		raw = raw[:i]
	}
	return Truncate(raw, 512)
}

// ShortenURL renders a url for a marker label: path only, elided in the middle.
func ShortenURL(raw string) string {
	s := raw
	if i := strings.Index(s, "://"); i >= 0 {
		if j := strings.IndexByte(s[i+3:], '/'); j >= 0 {
			s = s[i+3+j:]
		} else {
			s = "/"
		}
	}
	if len(s) <= 60 {
		return s
	}
	return s[:30] + "…" + s[len(s)-25:]
}

// requestLabel renders a request url for a network marker. A relative url
// is the page's own origin and shows as its path; an absolute one keeps its
// host, because for an API or a CDN on another origin the host is what tells
// one failing dependency from another.
func requestLabel(raw string) string {
	s := raw
	if i := strings.Index(s, "://"); i >= 0 {
		s = s[i+3:]
	}
	if len(s) <= 60 {
		return s
	}
	return s[:30] + "…" + s[len(s)-25:]
}

func appendUnique(list []string, v string) []string {
	if v == "" {
		return list
	}
	for _, existing := range list {
		if existing == v {
			return list
		}
	}
	return append(list, v)
}

// Truncate cuts s to n bytes on a rune boundary, so the result stays valid UTF-8.
func Truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	for n > 0 && s[n]&0xC0 == 0x80 {
		n--
	}
	return s[:n]
}

// NormalizeEmail lowercases and trims an address, so searches match.
func NormalizeEmail(s string) string { return strings.ToLower(strings.TrimSpace(s)) }

// MaxAttributes bounds custom attributes per session. Unbounded key sets
// would turn the GIN index into a liability and the filter UI unusable.
const MaxAttributes = 32

// ClampAttributes bounds and truncates a client's attribute map.
func ClampAttributes(in map[string]string) map[string]string {
	if len(in) == 0 {
		return nil
	}
	keys := make([]string, 0, len(in))
	for k := range in {
		keys = append(keys, k)
	}
	sort.Strings(keys) // deterministic under the cap
	out := make(map[string]string, len(in))
	for _, k := range keys {
		if len(out) >= MaxAttributes {
			break
		}
		key := Truncate(strings.TrimSpace(k), 64)
		if key == "" {
			continue
		}
		out[key] = Truncate(in[k], 256)
	}
	return out
}

// NormalizeUser bounds the identity fields and derives Anonymous.
func NormalizeUser(u User) User {
	out := User{ID: Truncate(strings.TrimSpace(u.ID), 128), Email: NormalizeEmail(Truncate(u.Email, 254)), Name: Truncate(strings.TrimSpace(u.Name), 128)}
	out.Anonymous = out.ID == "" && out.Email == ""
	return out
}
