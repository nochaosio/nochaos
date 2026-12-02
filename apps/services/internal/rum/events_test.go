package rum

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

func raw(events ...string) []json.RawMessage {
	out := make([]json.RawMessage, 0, len(events))
	for _, e := range events {
		out = append(out, json.RawMessage(e))
	}
	return out
}

func meta(ts int64, href string) string {
	return fmt.Sprintf(`{"type":4,"timestamp":%d,"data":{"href":%q,"width":1280,"height":720}}`, ts, href)
}
func snapshot(ts int64) string {
	return fmt.Sprintf(`{"type":2,"timestamp":%d,"data":{"node":{"type":0,"childNodes":[]},"initialOffset":{"top":0,"left":0}}}`, ts)
}
func click(ts int64, x, y float64, id int) string {
	return fmt.Sprintf(`{"type":3,"timestamp":%d,"data":{"source":2,"type":2,"x":%g,"y":%g,"id":%d}}`, ts, x, y, id)
}
func mutation(ts int64) string {
	return fmt.Sprintf(`{"type":3,"timestamp":%d,"data":{"source":0,"adds":[],"removes":[],"texts":[],"attributes":[]}}`, ts)
}
func consoleErr(ts int64, msg string) string {
	return fmt.Sprintf(`{"type":6,"timestamp":%d,"data":{"plugin":"rrweb/console@1","payload":{"level":"error","payload":[%q],"trace":[]}}}`, ts, msg)
}
func network(ts int64, status int) string {
	return fmt.Sprintf(`{"type":6,"timestamp":%d,"data":{"plugin":"rrweb/network@1","payload":{"requests":[{"method":"post","url":"https://api.example.com/cart?token=secret","status":%d}]}}}`, ts, status)
}
func vitals(ts int64, lcp float64, cls float64) string {
	return fmt.Sprintf(`{"type":5,"timestamp":%d,"data":{"tag":"nochaos/web-vitals@1","payload":{"url":"https://shop.example.com/checkout?step=2","final":false,"metrics":[{"name":"LCP","value":%g},{"name":"CLS","value":%g},{"name":"XYZ","value":1}],"navigation":{"type":"navigate","ttfb_ms":380,"dom_content_loaded_ms":1200,"load_ms":2100,"transfer_bytes":41000}}}}`, ts, lcp, cls)
}

func TestParseBatchValidatesAndSorts(t *testing.T) {
	if _, err := ParseBatch(nil); err == nil {
		t.Fatal("empty batch must be rejected")
	}
	if _, err := ParseBatch(raw(`{"type":3}`)); err == nil {
		t.Fatal("missing timestamp must be rejected")
	}
	if _, err := ParseBatch(raw(`{"type":9,"timestamp":1}`)); err == nil {
		t.Fatal("unknown type must be rejected")
	}
	if _, err := ParseBatch(raw(`not json`)); err == nil {
		t.Fatal("invalid JSON must be rejected")
	}
	b, err := ParseBatch(raw(click(3000, 1, 1, 1), snapshot(1000), meta(2000, "https://a/")))
	if err != nil {
		t.Fatal(err)
	}
	if !b.HasFullSnapshot || b.StartTS != 1000 || b.EndTS != 3000 || b.Events[0].Type != EventTypeFullSnapshot {
		t.Fatalf("batch not sorted or snapshot not seen: %+v", b)
	}
}

func TestAnalyseNavigationErrorsAndVitals(t *testing.T) {
	b, err := ParseBatch(raw(
		meta(1000, "https://shop.example.com/?utm=x#top"),
		snapshot(1001),
		consoleErr(1500, "TypeError: boom"),
		network(1600, 500),
		network(1700, 200),
		network(1800, 0),
		vitals(2000, 4800, 0.3),
		vitals(2500, 1200, 0.01),
		meta(3000, "https://shop.example.com/cart"),
	))
	if err != nil {
		t.Fatal(err)
	}
	a := b.Analyse(1000)
	if a.Counters.Navigations != 2 || a.Counters.ConsoleErrors != 1 || a.Counters.NetworkErrors != 2 || a.Counters.Errors != 3 {
		t.Fatalf("counters: %+v", a.Counters)
	}
	if got := a.URLs; len(got) != 2 || got[0] != "https://shop.example.com/" || got[1] != "https://shop.example.com/cart" {
		t.Fatalf("urls (query stripped, deduplicated): %v", got)
	}
	if a.ExitURL != "https://shop.example.com/cart" || a.Viewport == nil || a.Viewport.Width != 1280 {
		t.Fatalf("exit url %q viewport %+v", a.ExitURL, a.Viewport)
	}
	if a.Vitals == nil || *a.Vitals.LCPMs != 4800 || *a.Vitals.CLS != 0.3 {
		t.Fatalf("session vitals keep the worst reading: %+v", a.Vitals)
	}
	if len(a.PageViews) != 2 || a.PageViews[0].URL != "https://shop.example.com/checkout" || a.PageViews[0].LoadMs == nil || *a.PageViews[0].LoadMs != 2100 {
		t.Fatalf("page views: %+v", a.PageViews)
	}
	types := map[MarkerType]int{}
	for _, m := range a.Markers {
		types[m.Type]++
		if m.Type == MarkerNetworkError && strings.Contains(m.Label, "secret") {
			t.Fatalf("query string leaked into a marker: %q", m.Label)
		}
	}
	// Two poor vitals (LCP 4800, CLS 0.3) on the first reading, none on the second.
	if types[MarkerNavigation] != 2 || types[MarkerConsoleError] != 1 || types[MarkerNetworkError] != 2 || types[MarkerSlowPage] != 2 {
		t.Fatalf("markers: %v", types)
	}
	for i := 1; i < len(a.Markers); i++ {
		if a.Markers[i].T < a.Markers[i-1].T {
			t.Fatal("markers must be ordered by offset")
		}
	}
	if a.Markers[0].T != 0 {
		t.Fatalf("offsets are relative to the session start: %d", a.Markers[0].T)
	}
}

func TestRageAndDeadClicks(t *testing.T) {
	// Five clicks within 600 ms on the same node: one rage marker, not three.
	events := []string{snapshot(1000)}
	for i := int64(0); i < 5; i++ {
		events = append(events, click(2000+i*150, 100, 100, 7))
	}
	// The burst re-rendered something (alive); then a lone click that
	// produces a mutation (alive), and one that does not (dead).
	events = append(events, mutation(2800), click(10000, 500, 500, 9), mutation(10500), click(20000, 600, 600, 10), mutation(30000))
	b, err := ParseBatch(raw(events...))
	if err != nil {
		t.Fatal(err)
	}
	a := b.Analyse(1000)
	if a.Counters.Clicks != 7 || a.Counters.RageClicks != 1 {
		t.Fatalf("clicks %d rage %d", a.Counters.Clicks, a.Counters.RageClicks)
	}
	if a.Counters.DeadClicks != 1 {
		t.Fatalf("dead clicks: %d (want the click at 20000 only)", a.Counters.DeadClicks)
	}
	var dead []int64
	for _, m := range a.Markers {
		if m.Type == MarkerDeadClick {
			dead = append(dead, m.T)
		}
	}
	if len(dead) != 1 || dead[0] != 19000 {
		t.Fatalf("dead click offsets: %v", dead)
	}
}

func TestDeadClickTrailingWindowIsNotJudged(t *testing.T) {
	// The last click has no mutation after it yet: the next batch may carry it.
	b, _ := ParseBatch(raw(snapshot(1000), click(5000, 1, 1, 1)))
	if a := b.Analyse(1000); a.Counters.DeadClicks != 0 {
		t.Fatal("a click at the end of a batch must not be reported dead")
	}
}

func TestRageClicksByGeometryWhenNoNodeId(t *testing.T) {
	b, _ := ParseBatch(raw(snapshot(1000), click(2000, 10, 10, 0), click(2200, 20, 15, 0), click(2400, 15, 25, 0), click(2600, 400, 400, 0)))
	a := b.Analyse(1000)
	if a.Counters.RageClicks != 1 {
		t.Fatalf("three clicks within 30px in 400 ms are a rage click: %d", a.Counters.RageClicks)
	}
}

func TestInactivityAndMarkerCap(t *testing.T) {
	events := []string{snapshot(1000), click(2000, 1, 1, 1), click(20000, 1, 1, 2)}
	for i := int64(0); i < 300; i++ {
		events = append(events, consoleErr(30000+i, "err"))
	}
	b, _ := ParseBatch(raw(events...))
	a := b.Analyse(1000)
	if a.Counters.InactivityMs != 18000+10000 {
		t.Fatalf("inactivity: %d", a.Counters.InactivityMs)
	}
	if len(a.Markers) != MaxMarkersPerBatch || a.Counters.ConsoleErrors != 300 {
		t.Fatalf("markers capped at %d (got %d) but counters keep counting (%d)", MaxMarkersPerBatch, len(a.Markers), a.Counters.ConsoleErrors)
	}
}

func TestVitalsRejectAbsurdValues(t *testing.T) {
	b, _ := ParseBatch(raw(snapshot(1000), vitals(2000, 99*60*1000, -1)))
	a := b.Analyse(1000)
	// LCP of 99 minutes and a negative CLS are dropped, but navigation
	// timing still makes the page view count as measured.
	if a.Vitals == nil || a.Vitals.LCPMs != nil || a.Vitals.CLS != nil || len(a.PageViews) != 1 {
		t.Fatalf("vitals %+v page views %d", a.Vitals, len(a.PageViews))
	}
}

func TestClientMarkersAreClamped(t *testing.T) {
	a := &Analysis{}
	a.MergeClientMarkers([]Marker{
		{T: -5, Type: "weird", Label: strings.Repeat("x", 500), Level: "verylonglevelname!!"},
		{T: 10, Type: MarkerError, Label: "Unhandled"},
	})
	if len(a.Markers) != 2 || a.Markers[0].T != 0 || a.Markers[0].Type != MarkerCustom || len(a.Markers[0].Label) != 200 || len(a.Markers[0].Level) != 16 {
		t.Fatalf("clamping: %+v", a.Markers[0])
	}
	if a.Counters.Errors != 1 {
		t.Fatalf("a client error marker counts as an error: %d", a.Counters.Errors)
	}
}

func TestRateVital(t *testing.T) {
	cases := []struct {
		name  string
		value float64
		want  Rating
	}{
		{"LCP", 2500, RatingGood}, {"LCP", 2501, RatingNeedsWork}, {"LCP", 4001, RatingPoor},
		{"CLS", 0.1, RatingGood}, {"CLS", 0.2, RatingNeedsWork}, {"CLS", 0.26, RatingPoor},
		{"INP", 199, RatingGood}, {"INP", 501, RatingPoor},
		{"NEW", 1e9, RatingGood},
	}
	for _, c := range cases {
		if got := RateVital(c.name, c.value); got != c.want {
			t.Errorf("%s %g: %s, want %s", c.name, c.value, got, c.want)
		}
	}
	if !WorseRating(RatingPoor, RatingGood) || WorseRating(RatingGood, RatingNeedsWork) {
		t.Fatal("rating order")
	}
}

func TestHelpers(t *testing.T) {
	if SanitizeURL("https://a/b?x=1#f") != "https://a/b" {
		t.Fatal("sanitize")
	}
	if ShortenURL("https://host/path") != "/path" || ShortenURL("https://host") != "/" {
		t.Fatal("shorten")
	}
	long := "https://host/" + strings.Repeat("a", 100)
	if s := ShortenURL(long); len(s) > 70 || !strings.Contains(s, "…") {
		t.Fatalf("elided: %q", s)
	}
	if Truncate("héllo", 2) != "h" {
		t.Fatal("truncate must not split a rune")
	}
	if !ValidID("0f2f8b0c-1f2e-4a4a-9a1a-6f6b1b2c3d4e") || ValidID("../x") || ValidID("short") {
		t.Fatal("id validation")
	}
	attrs := map[string]string{}
	for i := 0; i < 40; i++ {
		attrs[fmt.Sprintf("k%02d", i)] = "v"
	}
	attrs[" "] = "dropped"
	if got := ClampAttributes(attrs); len(got) != MaxAttributes || got["k00"] != "v" {
		t.Fatalf("attributes capped at %d: %d", MaxAttributes, len(got))
	}
	u := NormalizeUser(User{Email: " Ana@Example.com "})
	if u.Email != "ana@example.com" || u.Anonymous {
		t.Fatalf("user: %+v", u)
	}
	if !NormalizeUser(User{}).Anonymous {
		t.Fatal("no id and no email is anonymous")
	}
}

func TestParseUserAgent(t *testing.T) {
	chrome := ParseUserAgent("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.7390.54 Safari/537.36")
	if chrome.Browser != "Chrome" || chrome.BrowserVersion != "141" || chrome.OS != "Linux" || chrome.DeviceType != DeviceDesktop {
		t.Fatalf("%+v", chrome)
	}
	iphone := ParseUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1")
	if iphone.Browser != "Safari" || iphone.DeviceType != DeviceMobile || iphone.OS != "iOS" {
		t.Fatalf("%+v", iphone)
	}
	bot := ParseUserAgent("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)")
	if bot.DeviceType != DeviceBot {
		t.Fatalf("%+v", bot)
	}
	if empty := ParseUserAgent(""); empty.DeviceType != DeviceUnknown || empty.Browser != "Unknown" {
		t.Fatalf("%+v", empty)
	}
	get := func(h string) string {
		if h == "CF-IPCountry" {
			return "br"
		}
		return ""
	}
	if CountryFromHeaders(get) != "BR" {
		t.Fatal("country from the edge header")
	}
}

func TestWebVitalsMerge(t *testing.T) {
	f := func(v float64) *float64 { return &v }
	a := &WebVitals{LCPMs: f(1000)}
	a.Merge(&WebVitals{LCPMs: f(3000), CLS: f(0.2)})
	a.Merge(&WebVitals{LCPMs: f(500)})
	a.Merge(nil)
	if *a.LCPMs != 3000 || *a.CLS != 0.2 || a.INPMs != nil || a.Empty() {
		t.Fatalf("%+v", a)
	}
	var none *WebVitals
	if !none.Empty() {
		t.Fatal("nil is empty")
	}
}

func TestSoftNavigationIsAPageView(t *testing.T) {
	nav := func(ts int64, url string) string {
		return fmt.Sprintf(`{"type":5,"timestamp":%d,"data":{"tag":"nochaos/navigation@1","payload":{"url":%q}}}`, ts, url)
	}
	b, err := ParseBatch(raw(meta(1000, "https://shop.example.com/"), snapshot(1001), nav(2000, "https://shop.example.com/produtos?page=2"), nav(3000, "https://shop.example.com/produtos/42"), nav(3500, "")))
	if err != nil {
		t.Fatal(err)
	}
	a := b.Analyse(1000)
	if a.Counters.Navigations != 3 || len(a.URLs) != 3 || a.ExitURL != "https://shop.example.com/produtos/42" {
		t.Fatalf("navigations %d urls %v exit %q", a.Counters.Navigations, a.URLs, a.ExitURL)
	}
	if len(a.PageViews) != 2 || a.PageViews[0].URL != "https://shop.example.com/produtos" || !a.PageViews[0].Vitals.Empty() || a.PageViews[0].LoadMs != nil {
		t.Fatalf("a soft navigation is a page view without load metrics: %+v", a.PageViews)
	}
	if a.Vitals != nil {
		t.Fatalf("a navigation measures nothing: %+v", a.Vitals)
	}
}

func TestCLSAboveTheCeilingIsRejected(t *testing.T) {
	b, _ := ParseBatch(raw(snapshot(1000), vitals(2000, 1200, 50), vitals(2500, 1200, 0)))
	a := b.Analyse(1000)
	if a.Vitals == nil || a.Vitals.CLS == nil || *a.Vitals.CLS != 0 {
		t.Fatalf("CLS 50 is dropped, CLS 0 is a sample: %+v", a.Vitals)
	}
	if a.PageViews[0].Vitals.CLS != nil {
		t.Fatalf("forged CLS kept on the page view: %v", *a.PageViews[0].Vitals.CLS)
	}
}

func TestUncaughtConsoleCopyIsNotCountedTwice(t *testing.T) {
	uncaught := `{"type":6,"timestamp":1500,"data":{"plugin":"rrweb/console@1","payload":{"level":"error","payload":["\"Uncaught Error: boom\""],"trace":[],"uncaught":true}}}`
	b, _ := ParseBatch(raw(snapshot(1000), uncaught, consoleErr(1600, `"qa console error 1"`)))
	a := b.Analyse(1000)
	a.MergeClientMarkers([]Marker{{T: 500, Type: MarkerError, Label: "Uncaught Error: boom"}})
	if a.Counters.Errors != 2 || a.Counters.ConsoleErrors != 1 {
		t.Fatalf("one uncaught error and one console.error: %+v", a.Counters)
	}
	// rrweb encodes each argument as JSON before the event: no quotes in the label.
	for _, m := range a.Markers {
		if m.Type == MarkerConsoleError && m.Label != "qa console error 1" {
			t.Fatalf("console label %q", m.Label)
		}
	}
}

func TestNetworkLabelKeepsTheHostOfAnotherOrigin(t *testing.T) {
	req := func(url string) string {
		return fmt.Sprintf(`{"type":6,"timestamp":1500,"data":{"plugin":"rrweb/network@1","payload":{"requests":[{"method":"get","url":%q,"status":0}]}}}`, url)
	}
	b, _ := ParseBatch(raw(snapshot(1000), req("http://127.0.0.1:9/api?token=x"), req("/api/orders")))
	a := b.Analyse(1000)
	if len(a.Markers) != 2 || a.Markers[0].Label != "0 GET 127.0.0.1:9/api" || a.Markers[1].Label != "0 GET /api/orders" {
		t.Fatalf("labels: %+v", a.Markers)
	}
}
