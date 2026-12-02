package loadgen

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"fmt"
	mrand "math/rand/v2"
	"time"
)

// Synthetic browser sessions for the real user monitoring module: rrweb
// batches (meta, a full snapshot of a small store page, clicks, mutations,
// console and network plugin events, Web Vitals) sent to /v1/rum/events the
// way the SDK does, then closed. Sessions are replayable in the portal.

var rumPages = []string{"/", "/products", "/products/42", "/cart", "/checkout", "/checkout/success"}

var userAgents = []string{
	"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.7390.54 Safari/537.36",
	"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.7390.54 Safari/537.36",
	"Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
	"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
	"Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.7390.54 Mobile Safari/537.36",
	"Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
	"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0",
}

var countries = []string{"BR", "BR", "BR", "US", "PT", "AR", "DE"}

type rrEvent struct {
	Type      int   `json:"type"`
	Timestamp int64 `json:"timestamp"`
	Data      any   `json:"data"`
}

// node builders of the rrweb serialized DOM.
func textNode(id int, s string) map[string]any {
	return map[string]any{"type": 3, "id": id, "textContent": s}
}
func element(id int, tag string, attrs map[string]any, children []any) map[string]any {
	if attrs == nil {
		attrs = map[string]any{}
	}
	return map[string]any{"type": 2, "id": id, "tagName": tag, "attributes": attrs, "childNodes": children}
}

const pageCSS = `body{margin:0;font:15px/1.5 system-ui,sans-serif;color:#1f2937;background:#f8fafc}header{display:flex;justify-content:space-between;padding:14px 28px;background:#111827;color:#fff}header nav a{color:#cbd5e1;margin-left:18px;text-decoration:none}main{padding:28px;max-width:960px;margin:0 auto}h1{margin:0 0 6px;font-size:28px}.sub{color:#64748b;margin:0 0 22px}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}.card{background:#fff;border:1px solid #e2e8f0;border-radius:8px;padding:16px}.card h3{margin:0 0 8px;font-size:16px}.price{color:#2563eb;font-weight:700;margin-bottom:10px}button{background:#2563eb;color:#fff;border:0;border-radius:6px;padding:9px 14px;font-weight:600;cursor:pointer}button.ghost{background:#eff6ff;color:#1d4ed8}#cta{margin-top:24px;padding:12px 22px}.banner{margin:0 0 18px;padding:12px;border-radius:6px;background:#fef2f2;color:#991b1b;border:1px solid #fecaca}footer{padding:18px 28px;color:#94a3b8;font-size:13px}`

// titles per page.
var pageTitles = map[string]string{
	"/": "Everything for your desk", "/products": "Products", "/products/42": "Mechanical Keyboard K7",
	"/cart": "Your cart", "/checkout": "Checkout", "/checkout/success": "Order confirmed",
}

// snapshot builds the full snapshot of a store page. Node ids matter: the
// mutations below reference them.
func snapshot(path string) map[string]any {
	cards := []any{
		element(41, "div", map[string]any{"class": "card"}, []any{element(42, "h3", nil, []any{textNode(43, "Mechanical Keyboard K7")}), element(44, "div", map[string]any{"class": "price"}, []any{textNode(45, "R$ 749,00")}), element(46, "button", map[string]any{"class": "ghost"}, []any{textNode(47, "Add to cart")})}),
		element(48, "div", map[string]any{"class": "card"}, []any{element(49, "h3", nil, []any{textNode(52, "Ultrawide Monitor U34")}), element(53, "div", map[string]any{"class": "price"}, []any{textNode(54, "R$ 3.290,00")}), element(55, "button", map[string]any{"class": "ghost"}, []any{textNode(56, "Add to cart")})}),
		element(57, "div", map[string]any{"class": "card"}, []any{element(58, "h3", nil, []any{textNode(59, "Precision Mouse M2")}), element(62, "div", map[string]any{"class": "price"}, []any{textNode(63, "R$ 419,00")}), element(64, "button", map[string]any{"class": "ghost"}, []any{textNode(65, "Add to cart")})}),
	}
	head := element(4, "head", nil, []any{element(5, "style", nil, []any{textNode(6, pageCSS)}), element(7, "title", nil, []any{textNode(8, "Northwind Supply")})})
	header := element(10, "header", nil, []any{
		element(11, "div", map[string]any{"class": "brand"}, []any{textNode(12, "NORTHWIND")}),
		element(13, "nav", nil, []any{element(14, "a", map[string]any{"href": "/products"}, []any{textNode(15, "Products")}), element(16, "a", map[string]any{"href": "/cart"}, []any{textNode(17, "Cart")})}),
	})
	main := element(25, "main", nil, []any{
		element(50, "div", map[string]any{"id": "banner-slot"}, []any{}),
		element(30, "h1", nil, []any{textNode(31, pageTitles[path])}),
		element(32, "p", map[string]any{"class": "sub"}, []any{textNode(33, "Free shipping on orders over R$ 300")}),
		element(40, "div", map[string]any{"class": "grid"}, cards),
		element(60, "button", map[string]any{"id": "cta"}, []any{textNode(61, "Continue")}),
	})
	body := element(9, "body", nil, []any{header, main, element(70, "footer", nil, []any{textNode(71, "© 2026 Northwind Supply")})})
	doc := map[string]any{"type": 0, "id": 1, "childNodes": []any{map[string]any{"type": 1, "id": 2, "name": "html", "publicId": "", "systemId": ""}, element(3, "html", map[string]any{"lang": "pt-BR"}, []any{head, body})}}
	return map[string]any{"node": doc, "initialOffset": map[string]any{"top": 0, "left": 0}}
}

type rumSession struct {
	id        string
	startedAt time.Time
	events    []rrEvent
	t         int64 // current offset in ms
	nextID    int
	errors    bool
	rage      bool
}

func (s *rumSession) at() int64 { return s.startedAt.UnixMilli() + s.t }

func (s *rumSession) emit(typ int, data any) {
	s.events = append(s.events, rrEvent{Type: typ, Timestamp: s.at(), Data: data})
}

func (s *rumSession) advance(ms int) { s.t += int64(ms) }

func (s *rumSession) page(path string, width, height int, vitalsBad bool) {
	s.emit(4, map[string]any{"href": "https://shop.example.com" + path, "width": width, "height": height})
	s.advance(2)
	s.emit(2, snapshot(path))
	s.advance(50)
	lcp := lognormal(1700)
	inp := lognormal(120)
	cls := mrand.Float64() * 0.08
	if vitalsBad {
		lcp, inp, cls = lognormal(4800), lognormal(420), 0.2+mrand.Float64()*0.2
	}
	nav := map[string]any{"type": "navigate", "ttfb_ms": int(lognormal(300)), "dom_content_loaded_ms": int(lcp * 0.6), "load_ms": int(lcp * 1.2), "transfer_bytes": 80000 + mrand.IntN(400000)}
	s.emit(5, map[string]any{"tag": "nochaos/web-vitals@1", "payload": map[string]any{"url": "https://shop.example.com" + path, "final": false,
		"metrics": []map[string]any{{"name": "LCP", "value": int(lcp)}, {"name": "CLS", "value": cls}, {"name": "INP", "value": int(inp)}, {"name": "FCP", "value": int(lcp * 0.7)}, {"name": "TTFB", "value": nav["ttfb_ms"]}}, "navigation": nav}})
	s.advance(300 + mrand.IntN(1500))
}

func (s *rumSession) mouse(x, y int) {
	s.emit(3, map[string]any{"source": 1, "positions": []map[string]any{{"x": x, "y": y, "id": 9, "timeOffset": 0}}})
}

func (s *rumSession) click(nodeID, x, y int) {
	s.emit(3, map[string]any{"source": 2, "type": 2, "id": nodeID, "x": x, "y": y})
}

// mutate changes the subtitle text so a click counts as alive.
func (s *rumSession) mutate(text string) {
	s.emit(3, map[string]any{"source": 0, "texts": []map[string]any{{"id": 33, "value": text}}, "attributes": []any{}, "removes": []any{}, "adds": []any{}})
}

func (s *rumSession) banner(text string) {
	s.nextID++
	id := 100 + s.nextID
	s.emit(3, map[string]any{"source": 0, "texts": []any{}, "attributes": []any{}, "removes": []any{},
		"adds": []map[string]any{{"parentId": 50, "nextId": nil, "node": element(id, "div", map[string]any{"class": "banner"}, []any{textNode(id+1, text)})}}})
}

func (s *rumSession) consoleError(msg string) {
	s.emit(6, map[string]any{"plugin": "rrweb/console@1", "payload": map[string]any{"level": "error", "payload": []string{msg}, "trace": []string{"at checkout.js:42:11"}}})
}

func (s *rumSession) request(method, url string, status int, ms int) {
	s.emit(6, map[string]any{"plugin": "rrweb/network@1", "payload": map[string]any{"requests": []map[string]any{{"type": "fetch", "method": method, "url": url, "status": status, "start_time": s.at(), "end_time": s.at() + int64(ms)}}}})
}

// buildRUMSession scripts one visit through the store.
func buildRUMSession(now time.Time) *rumSession {
	pages := 1 + mrand.IntN(5)
	s := &rumSession{id: uuid(), startedAt: now.Add(-time.Duration(20+mrand.IntN(240)) * time.Second)}
	mobile := mrand.Float64() < 0.35
	w, h := 1440, 900
	if mobile {
		w, h = 390, 844
	}
	s.errors = mrand.Float64() < 0.12 || (incident() && mrand.Float64() < 0.5)
	s.rage = mrand.Float64() < 0.08
	for i := 0; i < pages; i++ {
		path := rumPages[mrand.IntN(len(rumPages))]
		if i == 0 {
			path = "/"
		}
		s.page(path, w, h, mrand.Float64() < 0.2)
		for j := 0; j < 2+mrand.IntN(4); j++ {
			s.mouse(100+mrand.IntN(w-200), 100+mrand.IntN(h-200))
			s.advance(200 + mrand.IntN(900))
		}
		s.click(46, 300, 420)
		s.advance(120)
		s.mutate("Added to cart")
		s.advance(400 + mrand.IntN(1200))
		if path == "/checkout" {
			s.click(60, 120, 700)
			s.advance(90)
			if s.errors {
				s.request("POST", "https://api.shop.example.com/orders?cart=abc", 502, 1400)
				s.consoleError("TypeError: Cannot read properties of undefined (reading 'total')")
				s.banner("Payment failed. Please try again.")
			} else {
				s.request("POST", "https://api.shop.example.com/orders", 201, 180+mrand.IntN(300))
				s.mutate("Order placed")
			}
			s.advance(600)
		}
		if s.rage && i == pages-1 {
			for k := 0; k < 5; k++ {
				s.click(60, 118+k, 702)
				s.advance(140)
			}
			s.advance(4000) // nothing happens: dead click too
		}
		if mrand.Float64() < 0.3 {
			s.advance(6000 + mrand.IntN(20000)) // dead air
		}
	}
	return s
}

// uuid is a RFC 4122 v4 id, as the SDK generates.
func uuid() string {
	b := randID(16)
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

// batches splits the session into the request bodies the SDK would send.
func (s *rumSession) batches(env string) [][]byte {
	meta := map[string]any{
		"sdk": "nochaos-browser", "sdk_version": "loadgen", "started_at": s.startedAt.UTC().Format(time.RFC3339Nano),
		"entry_url": "https://shop.example.com/?utm_source=demo", "client": map[string]any{"user_agent": userAgents[mrand.IntN(len(userAgents))], "screen": map[string]any{"width": 1440, "height": 900}, "language": "pt-BR", "timezone": "America/Sao_Paulo"},
		"attributes": map[string]string{"release": "2026.10." + fmt.Sprint(1+mrand.IntN(3)), "plan": []string{"free", "pro", "enterprise"}[mrand.IntN(3)], "env": env},
	}
	if mrand.Float64() < 0.6 {
		meta["user"] = map[string]any{"id": fmt.Sprintf("user_%d", 1000+mrand.IntN(400)), "email": fakeEmail(), "name": "Demo Visitor"}
	}
	var out [][]byte
	size := 60
	for i := 0; i*size < len(s.events); i++ {
		end := min((i+1)*size, len(s.events))
		body := map[string]any{"session_id": s.id, "seq": i + 1, "events": s.events[i*size : end]}
		if i == 0 {
			body["meta"] = meta
		}
		if i == 0 && s.errors {
			body["markers"] = []map[string]any{{"t": 1500, "type": "error", "label": "Unhandled promise rejection: cart is undefined", "level": "error"}}
		}
		raw, _ := json.Marshal(body)
		var buf bytes.Buffer
		zw := gzip.NewWriter(&buf)
		_, _ = zw.Write(raw)
		_ = zw.Close()
		out = append(out, buf.Bytes())
	}
	return out
}

// rumUserAgent is sent as the request's User-Agent too, so the collector's
// fallback agrees with the meta.
func rumCountry() string { return countries[mrand.IntN(len(countries))] }
