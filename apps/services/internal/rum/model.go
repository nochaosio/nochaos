// Package rum holds the domain of real user monitoring and session replay:
// the session document, the signals derived from an rrweb event stream
// (errors, rage clicks, dead clicks, navigations, Core Web Vitals) and the
// user-agent parsing behind the browser/OS/device facets.
//
// Everything here is pure: no I/O, no clock. The collector and the API feed
// it batches and persist what it returns.
package rum

import (
	"regexp"
	"time"
)

// SchemaVersion is stamped on every chunk object, so a reader can refuse a
// layout it does not understand instead of mis-rendering it.
const SchemaVersion = 1

// idPattern constrains every identifier that becomes part of an object key.
// Anything outside this set could walk out of its prefix ("../") or break
// key parsing.
var idPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{8,64}$`)

// ValidID reports whether s is safe to embed in an object storage key.
func ValidID(s string) bool { return idPattern.MatchString(s) }

// Status is the lifecycle state of a recording.
type Status string

const (
	// StatusActive means events may still arrive.
	StatusActive Status = "active"
	// StatusClosed means the client explicitly ended the session.
	StatusClosed Status = "closed"
	// StatusExpired means the reaper closed it after an idle timeout.
	StatusExpired Status = "expired"
)

// DeviceType is a coarse device classification derived from the user agent.
type DeviceType string

const (
	DeviceDesktop DeviceType = "desktop"
	DeviceTablet  DeviceType = "tablet"
	DeviceMobile  DeviceType = "mobile"
	DeviceBot     DeviceType = "bot"
	DeviceUnknown DeviceType = "unknown"
)

// MarkerType classifies a timeline annotation. Consumers must render unknown
// types generically rather than dropping them.
type MarkerType string

const (
	MarkerError        MarkerType = "error"
	MarkerConsoleError MarkerType = "console_error"
	MarkerNetworkError MarkerType = "network_error"
	MarkerNavigation   MarkerType = "navigation"
	MarkerRageClick    MarkerType = "rage_click"
	MarkerDeadClick    MarkerType = "dead_click"
	MarkerSlowPage     MarkerType = "slow_page"
	MarkerCustom       MarkerType = "custom"
)

// User is the end user whose session was recorded, as identified by the
// customer application. Every field is optional: an anonymous session
// carries none of them.
type User struct {
	ID        string `json:"id,omitempty"`
	Email     string `json:"email,omitempty"`
	Name      string `json:"name,omitempty"`
	Anonymous bool   `json:"anonymous"`
}

// Screen is the recorded viewport, used to scale the replay canvas.
type Screen struct {
	Width  int `json:"width"`
	Height int `json:"height"`
}

// Client describes the recording environment. Everything except UserAgent
// is derived server side, so a hostile client cannot forge browser/OS facets.
type Client struct {
	SDK            string     `json:"sdk,omitempty"`
	SDKVersion     string     `json:"sdk_version,omitempty"`
	UserAgent      string     `json:"user_agent,omitempty"`
	Browser        string     `json:"browser,omitempty"`
	BrowserVersion string     `json:"browser_version,omitempty"`
	OS             string     `json:"os,omitempty"`
	OSVersion      string     `json:"os_version,omitempty"`
	DeviceType     DeviceType `json:"device_type,omitempty"`
	Screen         Screen     `json:"screen"`
	Language       string     `json:"language,omitempty"`
	Timezone       string     `json:"timezone,omitempty"`
}

// Counters are the aggregates that power search filters and the session list.
type Counters struct {
	Errors        int   `json:"errors"`
	ConsoleErrors int   `json:"console_errors"`
	NetworkErrors int   `json:"network_errors"`
	Clicks        int   `json:"clicks"`
	RageClicks    int   `json:"rage_clicks"`
	DeadClicks    int   `json:"dead_clicks"`
	Navigations   int   `json:"navigations"`
	InactivityMs  int64 `json:"inactivity_ms"`
}

// Rating is the band a Web Vital reading falls into.
type Rating string

const (
	RatingGood      Rating = "good"
	RatingNeedsWork Rating = "needs-improvement"
	RatingPoor      Rating = "poor"
)

// VitalNames lists the Core Web Vitals (and supporting metrics) in display order.
var VitalNames = []string{"LCP", "CLS", "INP", "FCP", "TTFB"}

// vitalThresholds are Google's published Core Web Vitals boundaries, as
// [good, poor] pairs. They are applied server side rather than trusting the
// rating the client sent: the browser computes the value, the server decides
// what it means, so a patched SDK cannot report every page as green.
var vitalThresholds = map[string][2]float64{
	"LCP":  {2500, 4000},
	"CLS":  {0.1, 0.25},
	"INP":  {200, 500},
	"FCP":  {1800, 3000},
	"TTFB": {800, 1800},
}

// Thresholds returns the [good, poor] boundaries of a metric.
func Thresholds(name string) (good, poor float64, ok bool) {
	t, ok := vitalThresholds[name]
	return t[0], t[1], ok
}

// RateVital classifies a reading. An unknown metric rates as good rather
// than poor: a new metric a future SDK reports must not light up dashboards
// as a regression before anyone agreed a threshold for it.
func RateVital(name string, value float64) Rating {
	t, ok := vitalThresholds[name]
	if !ok {
		return RatingGood
	}
	switch {
	case value <= t[0]:
		return RatingGood
	case value <= t[1]:
		return RatingNeedsWork
	default:
		return RatingPoor
	}
}

// WorseRating reports whether a is a worse band than b.
func WorseRating(a, b Rating) bool {
	order := map[Rating]int{RatingGood: 0, RatingNeedsWork: 1, RatingPoor: 2}
	return order[a] > order[b]
}

// WebVitals is the per-session rollup of Core Web Vitals.
//
// Each field holds the worst reading seen, which is what an operator wants:
// a checkout whose third page took 6 s to paint is a slow checkout, however
// fast the first two pages were. A nil pointer means "not measured", which
// is different from a genuine zero.
type WebVitals struct {
	LCPMs  *float64 `json:"lcp_ms,omitempty"`
	CLS    *float64 `json:"cls,omitempty"`
	INPMs  *float64 `json:"inp_ms,omitempty"`
	FCPMs  *float64 `json:"fcp_ms,omitempty"`
	TTFBMs *float64 `json:"ttfb_ms,omitempty"`
}

// Empty reports whether nothing was measured.
func (v *WebVitals) Empty() bool {
	return v == nil || (v.LCPMs == nil && v.CLS == nil && v.INPMs == nil && v.FCPMs == nil && v.TTFBMs == nil)
}

// Merge folds another reading in, keeping the worse value of each metric.
func (v *WebVitals) Merge(other *WebVitals) {
	if other == nil {
		return
	}
	v.LCPMs = worse(v.LCPMs, other.LCPMs)
	v.CLS = worse(v.CLS, other.CLS)
	v.INPMs = worse(v.INPMs, other.INPMs)
	v.FCPMs = worse(v.FCPMs, other.FCPMs)
	v.TTFBMs = worse(v.TTFBMs, other.TTFBMs)
}

// worse returns the larger of two optional readings: every Core Web Vital
// is "lower is better".
func worse(a, b *float64) *float64 {
	switch {
	case b == nil:
		return a
	case a == nil:
		return b
	case *b > *a:
		return b
	default:
		return a
	}
}

// PageView is one measured page within a session, the row a RUM view is
// built from. A single-page app produces several per session, one per url.
type PageView struct {
	URL       string    `json:"url"`
	StartedAt time.Time `json:"started_at"`
	Vitals    WebVitals `json:"vitals"`

	// Navigation Timing, present only for a real document load.
	TTFBMs             *float64 `json:"nav_ttfb_ms,omitempty"`
	DomContentLoadedMs *float64 `json:"dom_content_loaded_ms,omitempty"`
	LoadMs             *float64 `json:"load_ms,omitempty"`
	TransferBytes      int64    `json:"transfer_bytes,omitempty"`
	NavigationType     string   `json:"navigation_type,omitempty"`
}

// Marker is a timeline annotation. T is milliseconds relative to the
// session's StartedAt, the offset space rrweb's Replayer seeks in, so the
// player can call replayer.play(marker.t) directly.
type Marker struct {
	T     int64      `json:"t"`
	Type  MarkerType `json:"type"`
	Label string     `json:"label,omitempty"`
	Level string     `json:"level,omitempty"`
}

// ChunkRef points at one stored batch of events.
type ChunkRef struct {
	Seq       int    `json:"seq"`
	Key       string `json:"key"`
	Events    int    `json:"events"`
	StartTS   int64  `json:"start_ts"` // epoch ms of the first event
	EndTS     int64  `json:"end_ts"`   // epoch ms of the last event
	SizeBytes int64  `json:"size_bytes"`
}

// Session is the complete session document the API serves.
type Session struct {
	SessionID   string `json:"session_id"`
	TenantID    string `json:"-"`
	Environment string `json:"environment"`

	Status      Status     `json:"status"`
	StartedAt   time.Time  `json:"started_at"`
	LastEventAt time.Time  `json:"last_event_at"`
	EndedAt     *time.Time `json:"ended_at"`
	DurationMs  int64      `json:"duration_ms"`

	ChunkCount int   `json:"chunk_count"`
	EventCount int   `json:"event_count"`
	SizeBytes  int64 `json:"size_bytes"`

	User    User   `json:"user"`
	Client  Client `json:"client"`
	Country string `json:"country,omitempty"`

	EntryURL string   `json:"entry_url,omitempty"`
	ExitURL  string   `json:"exit_url,omitempty"`
	URLs     []string `json:"urls,omitempty"`

	Counters   Counters          `json:"counters"`
	Attributes map[string]string `json:"attributes,omitempty"`
	Markers    []Marker          `json:"markers"`
	Chunks     []ChunkRef        `json:"chunks,omitempty"`

	// Vitals is the session-level worst-case rollup; PageViews holds the
	// per-url detail. Both are omitted for an SDK that does not measure them.
	Vitals    *WebVitals `json:"vitals,omitempty"`
	PageViews []PageView `json:"page_views"`

	// Replay tells whether the DOM recording was stored. A plan without
	// session replay keeps the signals (vitals, errors, clicks) and drops
	// the rrweb events, so the session is listed but cannot be played.
	Replay bool `json:"replay"`
	// HasGaps is set when the ingest observed a jump in the seq sequence:
	// the SDK dropped batches. The replay still plays, but is incomplete.
	HasGaps bool `json:"has_gaps,omitempty"`
}

// Summary is the projection used by the session list.
type Summary struct {
	SessionID   string     `json:"session_id"`
	Environment string     `json:"environment"`
	Status      Status     `json:"status"`
	StartedAt   time.Time  `json:"started_at"`
	EndedAt     *time.Time `json:"ended_at"`
	DurationMs  int64      `json:"duration_ms"`
	EventCount  int        `json:"event_count"`
	SizeBytes   int64      `json:"size_bytes"`

	UserID    string `json:"user_id,omitempty"`
	UserEmail string `json:"user_email,omitempty"`
	UserName  string `json:"user_name,omitempty"`
	Anonymous bool   `json:"anonymous"`

	Browser    string     `json:"browser,omitempty"`
	OS         string     `json:"os,omitempty"`
	DeviceType DeviceType `json:"device_type,omitempty"`
	Country    string     `json:"country,omitempty"`

	EntryURL string `json:"entry_url,omitempty"`
	ExitURL  string `json:"exit_url,omitempty"`

	ErrorCount     int `json:"error_count"`
	RageClickCount int `json:"rage_click_count"`
	DeadClickCount int `json:"dead_click_count"`
	ClickCount     int `json:"click_count"`
	PageCount      int `json:"page_count"`

	Vitals     *WebVitals        `json:"vitals,omitempty"`
	Attributes map[string]string `json:"attributes,omitempty"`
	Replay     bool              `json:"replay"`
	HasGaps    bool              `json:"has_gaps,omitempty"`
}
