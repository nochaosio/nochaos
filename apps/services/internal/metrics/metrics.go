// Package metrics exposes counters, gauges and histograms in the Prometheus
// text format, dependency-free, for the platform vmagent to scrape.
//
// Hot paths bind a series once (Counter, Histogram) and then only touch
// atomics. The by-name calls (Inc, Add, Observe) find the series through a
// copy-on-write index (by name, or by a hash of name and labels): no
// allocation and no lock once the series exists.
//
// A series appears in the output only after its first Inc, Add or Observe,
// so binding a handle up front does not publish zero-valued series.
package metrics

import (
	"hash/maphash"
	"maps"
	"math"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"unicode/utf8"
)

// DefaultBuckets (seconds) fit HTTP handlers and backend calls.
var DefaultBuckets = []float64{0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10}

type kind uint8

const (
	kindCounter kind = iota + 1
	kindGauge
	kindHistogram
)

func (k kind) String() string {
	switch k {
	case kindCounter:
		return "counter"
	case kindGauge:
		return "gauge"
	case kindHistogram:
		return "histogram"
	}
	return "untyped"
}

// Counter is a pre-bound counter series. Its methods are safe for concurrent use.
type Counter struct {
	v    atomic.Int64
	used atomic.Bool
}

func (c *Counter) Inc() { c.Add(1) }

func (c *Counter) Add(v int64) {
	c.v.Add(v)
	if !c.used.Load() {
		c.used.Store(true)
	}
}

// Histogram is a pre-bound histogram series with DefaultBuckets.
type Histogram struct {
	bounds []float64
	counts []atomic.Uint64 // per bucket, not cumulative; last is +Inf
	sum    atomic.Uint64   // float64 bits
}

// Observe records v (seconds).
func (h *Histogram) Observe(v float64) {
	i := 0 // first bucket with bound >= v; NaN lands in +Inf
	for i < len(h.bounds) && !(h.bounds[i] >= v) {
		i++
	}
	h.counts[i].Add(1)
	for {
		old := h.sum.Load()
		if h.sum.CompareAndSwap(old, math.Float64bits(math.Float64frombits(old)+v)) {
			return
		}
	}
}

type series struct {
	kind   kind
	name   string
	labels []string // key, value pairs
	text   string   // rendered {k="v",...}, "" without labels
	c      *Counter
	h      *Histogram
}

func (s *series) is(k kind, name string, labels []string) bool {
	return s.kind == k && s.name == name && slices.Equal(s.labels, labels)
}

// index is immutable once published: writers copy it, readers never lock.
type index struct {
	plain  [kindHistogram + 1]map[string]*series // series without labels, by kind and name
	hashed map[uint64][]*series                  // the others, by hash of name and labels
}

func (x *index) all(yield func(*series) bool) {
	for _, m := range x.plain {
		for _, s := range m {
			if !yield(s) {
				return
			}
		}
	}
	for _, chain := range x.hashed {
		for _, s := range chain {
			if !yield(s) {
				return
			}
		}
	}
}

type gauge struct {
	name, text string
	f          func() float64
}

type Registry struct {
	seed maphash.Seed
	idx  atomic.Pointer[index] // copy on write: readers never lock

	mu     sync.Mutex        // serializes writers of idx, and guards gauges and help
	gauges map[string]*gauge // key: name + rendered labels
	help   map[string]string
}

func New() *Registry {
	r := &Registry{seed: maphash.MakeSeed(), gauges: map[string]*gauge{}, help: map[string]string{}}
	r.idx.Store(&index{hashed: map[uint64][]*series{}})
	return r
}

// Help sets the # HELP text of the metric family name.
func (r *Registry) Help(name, text string) {
	r.mu.Lock()
	r.help[name] = text
	r.mu.Unlock()
}

// Counter returns the counter series name{labels}. labels are key, value pairs.
func (r *Registry) Counter(name string, labels ...string) *Counter {
	return r.get(kindCounter, name, labels).c
}

// Histogram returns the histogram series name{labels} with DefaultBuckets.
func (r *Registry) Histogram(name string, labels ...string) *Histogram {
	return r.get(kindHistogram, name, labels).h
}

// Inc increments counter name{labels}. labels are key, value pairs.
func (r *Registry) Inc(name string, labels ...string) { r.Add(name, 1, labels...) }

func (r *Registry) Add(name string, v int64, labels ...string) {
	if len(labels) == 0 {
		if s, ok := r.idx.Load().plain[kindCounter][name]; ok {
			s.c.Add(v)
			return
		}
	}
	r.get(kindCounter, name, labels).c.Add(v)
}

// Observe records v (seconds) in histogram name{labels} with DefaultBuckets.
func (r *Registry) Observe(name string, v float64, labels ...string) {
	if len(labels) == 0 {
		if s, ok := r.idx.Load().plain[kindHistogram][name]; ok {
			s.h.Observe(v)
			return
		}
	}
	r.get(kindHistogram, name, labels).h.Observe(v)
}

// Gauge sets (or replaces) the function read for gauge name{labels} at each scrape.
func (r *Registry) Gauge(name string, f func() float64, labels ...string) {
	labels = labels[:len(labels)&^1]
	text := renderLabels(labels)
	r.mu.Lock()
	r.gauges[name+text] = &gauge{name: name, text: text, f: f}
	r.mu.Unlock()
}

func (r *Registry) hash(name string, labels []string) uint64 {
	h := maphash.String(r.seed, name)
	for _, l := range labels {
		h = (h ^ maphash.String(r.seed, l)) * 0x100000001b3
	}
	return h
}

func (r *Registry) get(k kind, name string, labels []string) *series {
	labels = labels[:len(labels)&^1] // an unpaired trailing key is ignored
	if len(labels) == 0 {
		if s, ok := r.idx.Load().plain[k][name]; ok {
			return s
		}
		return r.create(0, k, name, nil)
	}
	h := r.hash(name, labels)
	for _, s := range r.idx.Load().hashed[h] {
		if s.is(k, name, labels) {
			return s
		}
	}
	return r.create(h, k, name, labels)
}

func (r *Registry) create(h uint64, k kind, name string, labels []string) *series {
	r.mu.Lock()
	defer r.mu.Unlock()
	old := r.idx.Load()
	if len(labels) == 0 {
		if s, ok := old.plain[k][name]; ok {
			return s
		}
	} else {
		for _, s := range old.hashed[h] {
			if s.is(k, name, labels) {
				return s
			}
		}
	}
	// Copying costs O(series) per new series: fine for the bounded label
	// sets used here (routes, codes, reasons), not for per-tenant labels.
	s := &series{kind: k, name: name, labels: slices.Clone(labels), text: renderLabels(labels)}
	switch k {
	case kindCounter:
		s.c = new(Counter)
	case kindHistogram:
		s.h = &Histogram{bounds: DefaultBuckets, counts: make([]atomic.Uint64, len(DefaultBuckets)+1)}
	}
	next := *old // the untouched maps are shared, never written again
	if len(labels) == 0 {
		next.plain[k] = maps.Clone(old.plain[k])
		if next.plain[k] == nil {
			next.plain[k] = map[string]*series{}
		}
		next.plain[k][name] = s
	} else {
		next.hashed = maps.Clone(old.hashed)
		next.hashed[h] = append(slices.Clip(old.hashed[h]), s)
	}
	r.idx.Store(&next)
	return s
}

// renderLabels renders {k="v",...} with the Prometheus text escaping.
func renderLabels(labels []string) string {
	if len(labels) == 0 {
		return ""
	}
	b := []byte{'{'}
	for i := 0; i+1 < len(labels); i += 2 {
		if i > 0 {
			b = append(b, ',')
		}
		b = append(b, labels[i]...)
		b = append(b, '=', '"')
		b = appendEscaped(b, labels[i+1], true)
		b = append(b, '"')
	}
	return string(append(b, '}'))
}

// appendEscaped escapes a label value (backslash, double quote, line feed) or
// a HELP text (backslash, line feed). Invalid UTF-8 becomes U+FFFD: the
// format requires UTF-8.
func appendEscaped(b []byte, v string, quote bool) []byte {
	for i := 0; i < len(v); {
		c := v[i]
		switch {
		case c == '\\':
			b = append(b, `\\`...)
		case c == '\n':
			b = append(b, `\n`...)
		case c == '"' && quote:
			b = append(b, `\"`...)
		case c < utf8.RuneSelf:
			b = append(b, c)
		default:
			r, n := utf8.DecodeRuneInString(v[i:])
			if r == utf8.RuneError && n == 1 {
				b = utf8.AppendRune(b, utf8.RuneError)
			} else {
				b = append(b, v[i:i+n]...)
			}
			i += n
			continue
		}
		i++
	}
	return b
}

// withLabel renders text plus one more label (le of a bucket).
func withLabel(text, key, value string) string {
	if text == "" {
		return "{" + key + `="` + value + `"}`
	}
	return text[:len(text)-1] + "," + key + `="` + value + `"}`
}

func formatFloat(v float64) string { return strconv.FormatFloat(v, 'g', -1, 64) }

type family struct {
	kind  kind
	lines []sample
}

type sample struct {
	key  string // label text, for a stable order
	text []string
}

func (r *Registry) ServeHTTP(w http.ResponseWriter, _ *http.Request) {
	idx := r.idx.Load()
	r.mu.Lock()
	gauges := make([]*gauge, 0, len(r.gauges))
	for _, g := range r.gauges {
		gauges = append(gauges, g)
	}
	help := make(map[string]string, len(r.help))
	for k, v := range r.help {
		help[k] = v
	}
	r.mu.Unlock()

	fams := map[string]*family{}
	add := func(k kind, name, key string, lines ...string) {
		f := fams[name]
		if f == nil {
			f = &family{kind: k}
			fams[name] = f
		}
		f.lines = append(f.lines, sample{key: key, text: lines})
	}
	for s := range idx.all {
		switch s.kind {
		case kindCounter:
			if s.c.used.Load() {
				add(kindCounter, s.name, s.text, s.name+s.text+" "+strconv.FormatInt(s.c.v.Load(), 10))
			}
		case kindHistogram:
			if lines := s.h.lines(s.name, s.text); lines != nil {
				add(kindHistogram, s.name, s.text, lines...)
			}
		}
	}
	for _, g := range gauges {
		add(kindGauge, g.name, g.text, g.name+g.text+" "+formatFloat(g.f()))
	}

	names := make([]string, 0, len(fams))
	for n := range fams {
		names = append(names, n)
	}
	slices.Sort(names)
	var b strings.Builder
	for _, n := range names {
		f := fams[n]
		if h, ok := help[n]; ok {
			b.WriteString("# HELP " + n + " ")
			b.Write(appendEscaped(nil, h, false))
			b.WriteByte('\n')
		}
		b.WriteString("# TYPE " + n + " " + f.kind.String() + "\n")
		slices.SortFunc(f.lines, func(a, b sample) int { return strings.Compare(a.key, b.key) })
		for _, s := range f.lines {
			for _, l := range s.text {
				b.WriteString(l)
				b.WriteByte('\n')
			}
		}
	}
	w.Header().Set("Content-Type", "text/plain; version=0.0.4")
	_, _ = w.Write([]byte(b.String()))
}

// lines renders buckets in le order, then _sum and _count; nil before the
// first observation.
func (h *Histogram) lines(name, text string) []string {
	var count uint64
	counts := make([]uint64, len(h.counts))
	for i := range h.counts {
		counts[i] = h.counts[i].Load()
		count += counts[i]
	}
	if count == 0 {
		return nil
	}
	out := make([]string, 0, len(counts)+2)
	var cum uint64
	for i, c := range counts {
		cum += c
		le := "+Inf"
		if i < len(h.bounds) {
			le = formatFloat(h.bounds[i])
		}
		out = append(out, name+"_bucket"+withLabel(text, "le", le)+" "+strconv.FormatUint(cum, 10))
	}
	return append(out,
		name+"_sum"+text+" "+formatFloat(math.Float64frombits(h.sum.Load())),
		name+"_count"+text+" "+strconv.FormatUint(count, 10))
}

var codes = func() (c [600]string) {
	for i := 100; i < len(c); i++ {
		c[i] = strconv.Itoa(i)
	}
	return c
}()

// Code is strconv.Itoa(code) without allocating for HTTP status codes.
func Code(code int) string {
	if code >= 100 && code < len(codes) {
		return codes[code]
	}
	return strconv.Itoa(code)
}
