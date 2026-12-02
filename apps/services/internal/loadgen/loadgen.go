// Package loadgen sends realistic OTLP/HTTP traces, logs and metrics plus
// JSON events (and optionally hosts, RUM sessions and AI traces) to the
// ingestion endpoint for one or more tenants, and measures the ingestion
// latency and status codes. The loadgen command (demos, load tests) and the
// API's fake data (fakedata.go) run it.
package loadgen

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	mrand "math/rand/v2"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"go.opentelemetry.io/collector/pdata/pcommon"
	"go.opentelemetry.io/collector/pdata/plog"
	"go.opentelemetry.io/collector/pdata/pmetric"
	"go.opentelemetry.io/collector/pdata/ptrace"
)

type endpoint struct {
	name      string
	medianMS  float64
	errorRate float64
}

type service struct {
	name      string
	endpoints []endpoint
	calls     []string // downstream services
}

var services = []service{
	{"frontend", []endpoint{{"GET /", 35, 0.002}, {"GET /product/:id", 60, 0.01}, {"POST /cart", 80, 0.02}, {"POST /order", 150, 0.01}}, []string{"cart", "catalog", "checkout"}},
	{"checkout", []endpoint{{"POST /checkout", 180, 0.03}, {"GET /checkout/:id", 25, 0.005}}, []string{"payment", "cart"}},
	{"payment", []endpoint{{"POST /charge", 240, 0.06}, {"POST /refund", 120, 0.01}}, nil},
	{"cart", []endpoint{{"GET /cart", 8, 0.001}, {"PUT /cart/item", 15, 0.004}}, nil},
	{"catalog", []endpoint{{"GET /products", 22, 0.0}, {"GET /products/:id", 12, 0.002}}, nil},
}

// databases each service queries (become service -> database edges).
var databases = map[string]struct{ system, op, namespace string }{
	"checkout": {"postgresql", "SELECT orders", "orders"},
	"payment":  {"postgresql", "INSERT payments", "payments"},
	"cart":     {"redis", "GET cart", ""},
	"catalog":  {"elasticsearch", "search products", "products"},
}

// Stats counts what a run sent.
type Stats struct {
	mu       sync.Mutex
	codes    map[string]int
	lat      []float64
	sent     atomic.Int64
	bytes    atomic.Int64
	spans    atomic.Int64
	failures atomic.Int64
}

func (s *Stats) record(kind string, code int, d time.Duration, n int) {
	s.mu.Lock()
	s.codes[fmt.Sprintf("%s:%d", kind, code)]++
	s.lat = append(s.lat, float64(d.Microseconds())/1000)
	s.mu.Unlock()
	s.sent.Add(1)
	s.bytes.Add(int64(n))
	if code >= 300 || code == 0 {
		s.failures.Add(1)
	}
}

func randID(n int) []byte {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return b
}

func lognormal(median float64) float64 {
	return median * math.Exp(mrand.NormFloat64()*0.5)
}

// incidents is set by -incidents; incident() reports whether one is happening now.
var incidents bool

func incident() bool { return incidents && time.Now().Minute()%20 < 4 }

// degrade applies the simulated incident to the services that depend on payments.
func degrade(svc string, median, errRate float64, t time.Time) (float64, float64) {
	if !incidentAt(t) {
		return median, errRate
	}
	switch svc {
	case "payment":
		return median * 4, math.Min(0.6, errRate*8+0.15)
	case "checkout":
		return median * 2.5, math.Min(0.4, errRate*4+0.05)
	}
	return median, errRate
}

// buildTraces creates `count` traces: a SERVER root span in frontend or
// checkout plus the CLIENT/SERVER pairs of its downstream calls, database
// CLIENT spans, and checkout's order messages (PRODUCER in checkout, CONSUMER
// in notification). See scenario.go for versions, retries and the breaker.
func buildTraces(count int, env string) ptrace.Traces {
	return buildTracesAt(count, env, time.Now())
}

func buildTracesAt(count int, env string, now time.Time) ptrace.Traces {
	td := ptrace.NewTraces()
	type resKey struct{ svc, version string }
	byService := map[resKey]ptrace.SpanSlice{}
	slice := func(svc, version string) ptrace.SpanSlice {
		k := resKey{svc, version}
		if s, ok := byService[k]; ok {
			return s
		}
		rs := td.ResourceSpans().AppendEmpty()
		rs.Resource().Attributes().PutStr("service.name", svc)
		rs.Resource().Attributes().PutStr("service.version", version)
		rs.Resource().Attributes().PutStr("deployment.environment.name", env)
		ss := rs.ScopeSpans().AppendEmpty()
		ss.Scope().SetName("loadgen")
		byService[k] = ss.Spans()
		return ss.Spans()
	}
	newSpan := func(svc, version string, tid pcommon.TraceID, parent pcommon.SpanID) (ptrace.Span, pcommon.SpanID) {
		var sid pcommon.SpanID
		copy(sid[:], randID(8))
		sp := slice(svc, version).AppendEmpty()
		sp.SetTraceID(tid)
		sp.SetSpanID(sid)
		sp.SetParentSpanID(parent)
		return sp, sid
	}
	setTimes := func(sp ptrace.Span, start time.Time, d time.Duration) {
		sp.SetStartTimestamp(pcommon.NewTimestampFromTime(start))
		sp.SetEndTimestamp(pcommon.NewTimestampFromTime(start.Add(d)))
	}
	for i := 0; i < count; i++ {
		var tid pcommon.TraceID
		copy(tid[:], randID(16))
		root := services[mrand.IntN(2)] // traffic enters at frontend or checkout
		// add creates the SERVER span of svc and everything below it; it
		// returns the duration and whether the request failed.
		var add func(svc service, parent pcommon.SpanID, start time.Time) (time.Duration, bool)
		add = func(svc service, parent pcommon.SpanID, start time.Time) (time.Duration, bool) {
			version := versionFor(svc.name, start, mrand.Float64())
			ep := svc.endpoints[mrand.IntN(len(svc.endpoints))]
			median, errRate := degrade(svc.name, ep.medianMS, ep.errorRate, start)
			if svc.name == "checkout" && ep.name == "POST /checkout" && regressed(version) && mrand.Float64() < 0.15 {
				median *= 3 // the regression: a slow tail, the median barely moves
			}
			d := time.Duration(lognormal(median) * float64(time.Millisecond))
			sp, sid := newSpan(svc.name, version, tid, parent)
			sp.SetName(ep.name)
			sp.SetKind(ptrace.SpanKindServer)
			method, route, _ := strings.Cut(ep.name, " ")
			sp.Attributes().PutStr("http.request.method", method)
			sp.Attributes().PutStr("http.route", route)
			if svc.name == "checkout" || svc.name == "payment" {
				// Fake personal data, so data controls (masking) have something to act on.
				sp.Attributes().PutStr("enduser.email", fakeEmail())
				sp.Attributes().PutStr("http.request.header.authorization", "Bearer "+hex.EncodeToString(randID(16)))
			}
			failed := mrand.Float64() < errRate
			downstreamFailed := false
			// Each downstream call is a CLIENT span in the caller, parent of the
			// callee's SERVER span: the shape real instrumentation produces and
			// the one service graphs are built from.
			for _, c := range svc.calls {
				callee, ok := serviceByName(c)
				if !ok || mrand.Float64() >= 0.7 {
					continue
				}
				if svc.name == "checkout" && c == "payment" && breakerOpen(start) {
					// Breaker open: fail fast, payment never sees the call. The
					// client span says so, like resilience4j instrumentation does.
					d = time.Duration(lognormal(3) * float64(time.Millisecond))
					cs, _ := newSpan(svc.name, version, tid, sid)
					cs.SetKind(ptrace.SpanKindClient)
					cs.SetName(method)
					cs.Attributes().PutStr("http.request.method", method)
					cs.Attributes().PutStr("server.address", callee.name)
					cs.Attributes().PutStr("peer.service", callee.name)
					cs.Attributes().PutStr("circuit_breaker.state", "open")
					cs.Status().SetCode(ptrace.StatusCodeError)
					cs.Status().SetMessage("circuit breaker is open")
					setTimes(cs, start.Add(time.Millisecond), time.Millisecond)
					failed = true
					continue
				}
				attempts := 1
				if svc.name == "checkout" && c == "payment" {
					attempts = maxAttempts
				}
				cstart := start.Add(d / 10)
				for a := 1; a <= attempts; a++ {
					cs, cid := newSpan(svc.name, version, tid, sid)
					cs.SetKind(ptrace.SpanKindClient)
					cs.SetName(method) // semconv HTTP client span name: {http.request.method}
					cs.Attributes().PutStr("http.request.method", method)
					cs.Attributes().PutStr("server.address", callee.name)
					cs.Attributes().PutStr("peer.service", callee.name)
					if a > 1 {
						cs.Attributes().PutInt("http.request.resend_count", int64(a-1))
					}
					cd, cfailed := add(callee, cid, cstart)
					cd += time.Millisecond
					setTimes(cs, cstart, cd)
					if cfailed {
						cs.Status().SetCode(ptrace.StatusCodeError)
						cs.Attributes().PutInt("http.response.status_code", 500)
					} else {
						cs.Attributes().PutInt("http.response.status_code", 200)
					}
					if end := cstart.Add(cd).Sub(start); end > d {
						d = end + d/5
					}
					if !cfailed {
						break
					}
					if a == attempts {
						downstreamFailed = true
					}
					cstart = cstart.Add(cd + time.Duration(20*a)*time.Millisecond) // backoff
				}
			}
			if db, ok := databases[svc.name]; ok && mrand.Float64() < 0.8 {
				q, _ := newSpan(svc.name, version, tid, sid)
				q.SetKind(ptrace.SpanKindClient)
				q.SetName(db.op)
				q.Attributes().PutStr("db.system.name", db.system)
				q.Attributes().PutStr("db.operation.name", db.op)
				if db.namespace != "" {
					q.Attributes().PutStr("db.namespace", db.namespace)
				}
				setTimes(q, start.Add(d/5), time.Duration(lognormal(4)*float64(time.Millisecond)))
			}
			if svc.name == "checkout" && ep.name == "POST /checkout" && !failed && !downstreamFailed {
				addOrderMessage(newSpan, setTimes, tid, sid, version, start.Add(d*9/10))
			}
			// A failed dependency usually fails the caller too (a cascade),
			// unless the caller has a fallback.
			if downstreamFailed && !failed && mrand.Float64() < 0.6 {
				failed = true
			}
			code := int64(200)
			if failed {
				code = 500
				typ, msg, stack := exceptionFor(svc.name, ep.name)
				if downstreamFailed {
					code = 502
				}
				sp.Status().SetCode(ptrace.StatusCodeError)
				sp.Status().SetMessage(msg)
				ev := sp.Events().AppendEmpty()
				ev.SetName("exception")
				ev.SetTimestamp(pcommon.NewTimestampFromTime(start.Add(d)))
				ev.Attributes().PutStr("exception.type", typ)
				ev.Attributes().PutStr("exception.message", msg)
				ev.Attributes().PutStr("exception.stacktrace", stack)
			}
			if svc.name == "checkout" && regressed(version) {
				// The regressed build went back to an old instrumentation library.
				sp.Attributes().PutInt("http.status_code", code)
			} else {
				sp.Attributes().PutInt("http.response.status_code", code)
			}
			setTimes(sp, start, d)
			return d, failed
		}
		add(root, pcommon.SpanID{}, now.Add(-2*time.Second))
	}
	return td
}

// addOrderMessage publishes the order to Kafka from checkout (PRODUCER) and
// consumes it in notification (CONSUMER, linked to the producer span), which
// then calls an external mail provider nobody instruments (a virtual node).
func addOrderMessage(newSpan func(svc, version string, tid pcommon.TraceID, parent pcommon.SpanID) (ptrace.Span, pcommon.SpanID),
	setTimes func(ptrace.Span, time.Time, time.Duration), tid pcommon.TraceID, parent pcommon.SpanID, version string, at time.Time) {
	p, pid := newSpan("checkout", version, tid, parent)
	p.SetKind(ptrace.SpanKindProducer)
	p.SetName("send orders")
	p.Attributes().PutStr("messaging.system", "kafka")
	p.Attributes().PutStr("messaging.destination.name", "orders")
	p.Attributes().PutStr("messaging.operation.type", "send")
	pd := time.Duration(lognormal(2) * float64(time.Millisecond))
	setTimes(p, at, pd)

	nv := versionFor("notification", at, 0)
	c, cid := newSpan("notification", nv, tid, pid)
	c.SetKind(ptrace.SpanKindConsumer)
	c.SetName("process orders")
	c.Attributes().PutStr("messaging.system", "kafka")
	c.Attributes().PutStr("messaging.destination.name", "orders")
	c.Attributes().PutStr("messaging.operation.type", "process")
	c.Attributes().PutStr("messaging.consumer.group.name", "notification")
	l := c.Links().AppendEmpty()
	l.SetTraceID(tid)
	l.SetSpanID(pid)
	cstart := at.Add(pd + time.Duration(lognormal(15)*float64(time.Millisecond))) // queue time
	cd := time.Duration(lognormal(40) * float64(time.Millisecond))
	setTimes(c, cstart, cd)

	m, _ := newSpan("notification", nv, tid, cid)
	m.SetKind(ptrace.SpanKindClient)
	m.SetName("POST")
	m.Attributes().PutStr("http.request.method", "POST")
	m.Attributes().PutStr("server.address", "api.mail-provider.example")
	m.Attributes().PutInt("http.response.status_code", 202)
	setTimes(m, cstart.Add(cd/4), cd/2)
}

func serviceByName(name string) (service, bool) {
	for _, s := range services {
		if s.name == name {
			return s, true
		}
	}
	return service{}, false
}

// exceptionFor returns a realistic exception for a failing endpoint; messages
// carry variable ids so error grouping has something to normalize.
func exceptionFor(service, endpoint string) (typ, msg, stack string) {
	order := fmt.Sprintf("A-%05d", mrand.IntN(99999))
	switch service {
	case "payment":
		if incident() || mrand.IntN(3) == 0 {
			typ, msg = "GatewayTimeoutException", fmt.Sprintf("payment gateway timed out after %dms", 2000+mrand.IntN(4000))
		} else {
			typ, msg = "PaymentDeclinedException", "card declined for order "+order
		}
	case "checkout":
		if mrand.IntN(2) == 0 {
			typ, msg = "java.lang.NullPointerException", "Cannot invoke \"Cart.getItems()\" because \"cart\" is null"
		} else {
			typ, msg = "InventoryUnavailableException", fmt.Sprintf("sku %d out of stock", 1000+mrand.IntN(500))
		}
	case "frontend":
		typ, msg = "UpstreamError", fmt.Sprintf("cart responded 503 after %dms", 50+mrand.IntN(400))
	case "cart":
		typ, msg = "RedisConnectionError", "connection reset by peer (redis-cart:6379)"
	default:
		typ, msg = "RuntimeError", "unexpected failure in "+endpoint
	}
	stack = fmt.Sprintf("%s: %s\n\tat %s.handler(%s.go:%d)\n\tat http.(*ServeMux).ServeHTTP(server.go:2747)\n\tat main.main(main.go:42)",
		typ, msg, service, service, 40+mrand.IntN(200))
	return typ, msg, stack
}

var firstNames = []string{"ana", "bruno", "carla", "diego", "elisa", "fabio", "gabi", "heitor"}

func fakeEmail() string {
	return fmt.Sprintf("%s.%d@example.com.br", firstNames[mrand.IntN(len(firstNames))], mrand.IntN(1000))
}

// fakeCPF returns a CPF with valid check digits (random, not a real person's).
func fakeCPF() string {
	d := make([]int, 11)
	for i := 0; i < 9; i++ {
		d[i] = mrand.IntN(10)
	}
	for _, n := range []int{9, 10} {
		sum := 0
		for i := 0; i < n; i++ {
			sum += d[i] * (n + 1 - i)
		}
		d[n] = sum * 10 % 11 % 10
	}
	return fmt.Sprintf("%d%d%d.%d%d%d.%d%d%d-%d%d", d[0], d[1], d[2], d[3], d[4], d[5], d[6], d[7], d[8], d[9], d[10])
}

func buildLogs(count int, env string) plog.Logs {
	return buildLogsAt(count, env, time.Now())
}

// logServices are the services that log: the request services plus the
// notification consumer.
var logServices = []string{"frontend", "checkout", "payment", "cart", "catalog", "notification"}

func buildLogsAt(count int, env string, now time.Time) plog.Logs {
	ld := plog.NewLogs()
	sevs := []struct {
		n    plog.SeverityNumber
		text string
		w    float64
	}{{plog.SeverityNumberInfo, "INFO", 0.8}, {plog.SeverityNumberWarn, "WARN", 0.12}, {plog.SeverityNumberError, "ERROR", 0.05}, {plog.SeverityNumberDebug, "DEBUG", 0.03}}
	for _, svc := range logServices {
		rl := ld.ResourceLogs().AppendEmpty()
		rl.Resource().Attributes().PutStr("service.name", svc)
		rl.Resource().Attributes().PutStr("service.version", versionFor(svc, now, mrand.Float64()))
		rl.Resource().Attributes().PutStr("deployment.environment.name", env)
		sl := rl.ScopeLogs().AppendEmpty()
		sl.Scope().SetName("loadgen")
		lr := sl.LogRecords()
		for i := 0; i < count/len(logServices)+1; i++ {
			r := lr.AppendEmpty()
			x := mrand.Float64()
			sev := sevs[0]
			for _, s := range sevs {
				if x < s.w {
					sev = s
					break
				}
				x -= s.w
			}
			body, override := logLine(svc, sev.text, now)
			if override != "" {
				sev = sevs[2] // incident lines are errors
			}
			r.SetSeverityNumber(sev.n)
			r.SetSeverityText(sev.text)
			r.SetTimestamp(pcommon.NewTimestampFromTime(now))
			r.Body().SetStr(body)
			var tid pcommon.TraceID
			copy(tid[:], randID(16))
			r.SetTraceID(tid)
		}
	}
	return ld
}

// logLine returns a log body from a handful of templates per service (what
// log patterns mine), plus incident-only templates; override is non-empty
// when the line is an incident line.
func logLine(svc, sev string, now time.Time) (body, override string) {
	n := mrand.IntN(100)
	if incidentAt(now) && (svc == "payment" || svc == "checkout") && n < 25 {
		if svc == "payment" {
			return fmt.Sprintf("circuit open for provider %s after %d consecutive failures", []string{"acme-pay", "paybr"}[mrand.IntN(2)], 5+mrand.IntN(20)), "incident"
		}
		return fmt.Sprintf("payment attempt %d for order A-%05d failed: gateway timeout", 1+mrand.IntN(maxAttempts), mrand.IntN(99999)), "incident"
	}
	switch svc {
	case "payment":
		switch {
		case n < 25:
			return fmt.Sprintf("charge authorized for %s (CPF %s) in %.1fms", fakeEmail(), fakeCPF(), lognormal(30)), ""
		case n < 60:
			return fmt.Sprintf("gateway latency %dms for provider %s", 20+mrand.IntN(400), []string{"acme-pay", "paybr"}[mrand.IntN(2)]), ""
		}
	case "checkout":
		switch {
		case n < 30:
			return fmt.Sprintf("order A-%05d created for user %d with %d items", mrand.IntN(99999), 1000+mrand.IntN(9000), 1+mrand.IntN(6)), ""
		case n < 45:
			return fmt.Sprintf("applied coupon %s to order A-%05d", []string{"WELCOME10", "FRETE", "BLACK50"}[mrand.IntN(3)], mrand.IntN(99999)), ""
		}
	case "frontend":
		switch {
		case n < 30:
			return fmt.Sprintf("rendered page %s in %.1fms", []string{"/", "/product/42", "/cart"}[mrand.IntN(3)], lognormal(40)), ""
		case n < 50:
			return fmt.Sprintf("cache miss for key product:%d", mrand.IntN(5000)), ""
		}
	case "cart":
		if n < 50 {
			return fmt.Sprintf("cart %x updated with %d items", randID(6), 1+mrand.IntN(9)), ""
		}
	case "catalog":
		if n < 50 {
			return fmt.Sprintf("search query returned %d hits in %.1fms", mrand.IntN(300), lognormal(15)), ""
		}
	case "notification":
		return fmt.Sprintf("sent order confirmation to %s", fakeEmail()), ""
	}
	if sev == "WARN" {
		return fmt.Sprintf("%s slow request: %.1fms over budget", svc, lognormal(80)), ""
	}
	return fmt.Sprintf("%s handled request in %.1fms", svc, lognormal(30)), ""
}

func buildMetrics(env string) pmetric.Metrics {
	md := pmetric.NewMetrics()
	for _, svc := range services {
		rm := md.ResourceMetrics().AppendEmpty()
		rm.Resource().Attributes().PutStr("service.name", svc.name)
		rm.Resource().Attributes().PutStr("deployment.environment.name", env)
		ms := rm.ScopeMetrics().AppendEmpty().Metrics()
		for _, m := range []struct {
			name string
			v    float64
		}{{"process.memory.usage", 50e6 + mrand.Float64()*20e6}, {"process.cpu.utilization", mrand.Float64() * 0.6}, {"app.queue.depth", float64(mrand.IntN(40))}} {
			g := ms.AppendEmpty()
			g.SetName(m.name)
			dp := g.SetEmptyGauge().DataPoints().AppendEmpty()
			dp.SetTimestamp(pcommon.NewTimestampFromTime(time.Now()))
			dp.SetDoubleValue(m.v)
		}
	}
	return md
}

// funnelSteps is the shop journey the loadgen walks users through, with the
// chance of going on to the next step: product funnels (module analytics)
// read it as funnel(user_id, WHERE type = 'page.view', ...).
var funnelSteps = []struct {
	typ  string
	next float64
}{{"page.view", 0.6}, {"cart.add", 0.65}, {"checkout.started", 0.75}, {"checkout.completed", 0}}

type journey struct {
	user    string
	step    int
	country string
	source  string
}

var (
	journeysMu sync.Mutex
	journeys   = map[string][]journey{} // per ingestion token
	journeySeq int
)

// journeyEvents starts a few journeys and moves every open one a step on
// (or ends it), so the steps of one user arrive in order, a batch apart.
func journeyEvents(tok string) []byte {
	journeysMu.Lock()
	defer journeysMu.Unlock()
	sources := []string{"web", "mobile"}
	countries := []string{"BR", "US", "PT", "AR"}
	open := journeys[tok]
	for i := 0; i < 3; i++ {
		journeySeq++
		open = append(open, journey{user: fmt.Sprintf("u-%06d", journeySeq), step: -1,
			country: countries[mrand.IntN(4)], source: sources[mrand.IntN(2)]})
	}
	var b bytes.Buffer
	next := open[:0]
	for _, j := range open {
		if j.step >= 0 && mrand.Float64() >= funnelSteps[j.step].next {
			continue // dropped out
		}
		j.step++
		ev := map[string]any{"event_type": funnelSteps[j.step].typ, "title": j.user + " " + funnelSteps[j.step].typ, "status": "info",
			"user_id": j.user, "country": j.country, "source": j.source}
		if funnelSteps[j.step].typ == "checkout.completed" {
			ev["status"] = "success"
			ev["amount"] = math.Round(lognormal(80)*100) / 100
			ev["order_id"] = fmt.Sprintf("J-%06d", journeySeq)
		}
		_ = json.NewEncoder(&b).Encode(ev)
		if funnelSteps[j.step].next > 0 {
			next = append(next, j)
		}
	}
	journeys[tok] = next
	return b.Bytes()
}

func buildEvents(count int) []byte {
	type kind struct{ typ, status, title string }
	kinds := []kind{
		{"checkout.completed", "success", "Order %s completed"},
		{"user.signup", "info", "New signup from %s"},
		{"cart.abandoned", "warning", "Cart abandoned with %d items"},
		{"payment.failed", "error", "Payment declined for order %s"},
		{"deploy", "info", "Deployed %s"},
	}
	sources := []string{"web", "mobile", "api", "worker"}
	countries := []string{"BR", "US", "PT", "AR"}
	var b bytes.Buffer
	for i := 0; i < count; i++ {
		k := kinds[mrand.IntN(len(kinds))]
		if k.typ == "deploy" && mrand.IntN(10) > 0 {
			k = kinds[mrand.IntN(4)] // deploys are rare
		}
		order := fmt.Sprintf("A-%05d", mrand.IntN(99999))
		var title string
		switch k.typ {
		case "user.signup":
			title = fmt.Sprintf(k.title, countries[mrand.IntN(4)])
		case "cart.abandoned":
			title = fmt.Sprintf(k.title, 1+mrand.IntN(5))
		case "deploy":
			title = fmt.Sprintf(k.title, services[mrand.IntN(len(services))].name+" v2."+fmt.Sprint(mrand.IntN(9)))
		default:
			title = fmt.Sprintf(k.title, order)
		}
		ev := map[string]any{
			"event_type": k.typ, "title": title, "status": k.status, "source": sources[mrand.IntN(len(sources))],
			"order_id": order, "amount": math.Round(lognormal(80)*100) / 100, "items": 1 + mrand.IntN(5),
			"country": countries[mrand.IntN(4)], "tags": []string{"team:" + []string{"payments", "growth", "platform"}[mrand.IntN(3)]},
		}
		_ = json.NewEncoder(&b).Encode(ev)
	}
	return b.Bytes()
}
