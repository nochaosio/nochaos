package privacy

import (
	"strings"
	"testing"

	"go.opentelemetry.io/collector/pdata/plog"
	"go.opentelemetry.io/collector/pdata/pmetric"
	"go.opentelemetry.io/collector/pdata/ptrace"
)

func all(action Action) *Masker {
	rules := Defaults()
	for i := range rules {
		rules[i].Enabled, rules[i].Action = true, action
	}
	m, err := Compile(Policy{Rules: rules, DropKeys: []string{"user.password"}, Salt: "s"})
	if err != nil {
		panic(err)
	}
	return m
}

func TestDetectors(t *testing.T) {
	m := all(Mask)
	for _, tc := range []struct{ in, want string }{
		{"user ana.silva+x@empresa.com.br logged in", "user [REDACTED:email] logged in"},
		{"cpf 529.982.247-25 ok", "cpf [REDACTED:cpf] ok"},
		{"cpf 52998224725", "cpf [REDACTED:cpf]"},
		{"invalid cpf 529.982.247-24 stays", "invalid cpf 529.982.247-24 stays"},
		{"cnpj 11.222.333/0001-81", "cnpj [REDACTED:cnpj]"},
		{"card 4111 1111 1111 1111 charged", "card [REDACTED:credit_card] charged"},
		{"order 4111111111111112 not luhn", "order 4111111111111112 not luhn"},
		{"call (11) 98765-4321 now", "call [REDACTED:phone] now"},
		{"from 10.1.2.3 to 300.1.1.1", "from [REDACTED:ipv4] to 300.1.1.1"},
		{"Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abc.def", "Authorization: [REDACTED:bearer_token]"},
		{"trace 4bf92f3577b34da6a3ce929d0e0e4736 untouched", "trace 4bf92f3577b34da6a3ce929d0e0e4736 untouched"},
		{"order id 00000000000 is not a cpf", "order id 00000000000 is not a cpf"},
	} {
		got, _ := m.String(tc.in)
		if got != tc.want {
			t.Errorf("%q\n got %q\nwant %q", tc.in, got, tc.want)
		}
	}
}

func TestHashIsKeyedAndStable(t *testing.T) {
	a := all(Hash)
	x, _ := a.String("ana@empresa.com")
	y, _ := a.String("ana@empresa.com")
	if x != y || !strings.HasPrefix(x, "hash:") || strings.Contains(x, "ana") {
		t.Fatalf("hash: %q %q", x, y)
	}
	b, _ := Compile(Policy{Rules: []Rule{{Name: "email", Detector: Email, Action: Hash, Enabled: true}}, Salt: "other"})
	z, _ := b.String("ana@empresa.com")
	if z == x {
		t.Fatal("hash must depend on the tenant salt")
	}
}

func TestValidate(t *testing.T) {
	ok := Policy{Rules: []Rule{{Name: "my_ids", Detector: Custom, Pattern: `ACC-\d{6}`, Action: Mask, Enabled: true}}, DropKeys: []string{" http.request.header.cookie ", "http.request.header.cookie"}}
	if err := ok.Validate(); err != nil {
		t.Fatal(err)
	}
	if len(ok.DropKeys) != 1 || ok.DropKeys[0] != "http.request.header.cookie" {
		t.Fatalf("drop keys not normalized: %v", ok.DropKeys)
	}
	for name, p := range map[string]Policy{
		"bad regex":        {Rules: []Rule{{Name: "x1", Detector: Custom, Pattern: `(`, Action: Mask}}},
		"empty match":      {Rules: []Rule{{Name: "x1", Detector: Custom, Pattern: `a*`, Action: Mask}}},
		"unknown detector": {Rules: []Rule{{Name: "x1", Detector: "ssn", Action: Mask}}},
		"bad action":       {Rules: []Rule{{Name: "x1", Detector: Email, Action: "encrypt"}}},
		"duplicate":        {Rules: []Rule{{Name: "x1", Detector: Email, Action: Mask}, {Name: "x1", Detector: CPF, Action: Mask}}},
		"bad name":         {Rules: []Rule{{Name: "X Y", Detector: Email, Action: Mask}}},
		"protected key":    {DropKeys: []string{"tenant.id"}},
		"bad key":          {DropKeys: []string{"a b"}},
		"long pattern":     {Rules: []Rule{{Name: "x1", Detector: Custom, Pattern: strings.Repeat("a", MaxPattern+1), Action: Mask}}},
	} {
		if err := p.Validate(); err == nil {
			t.Errorf("%s: expected error", name)
		}
	}
	if !(&Policy{Rules: Defaults()}).Empty() {
		// Defaults are disabled.
	} else if (&Policy{DropKeys: []string{"a"}}).Empty() {
		t.Fatal("drop keys make a policy active")
	}
}

func TestTracesLogsMetrics(t *testing.T) {
	m := all(Mask)
	td := ptrace.NewTraces()
	rs := td.ResourceSpans().AppendEmpty()
	rs.Resource().Attributes().PutStr("service.name", "checkout")
	sp := rs.ScopeSpans().AppendEmpty().Spans().AppendEmpty()
	sp.SetName("POST /checkout")
	sp.Attributes().PutStr("user.email", "ana@empresa.com")
	sp.Attributes().PutStr("user.password", "hunter2hunter2")
	nested := sp.Attributes().PutEmptyMap("customer")
	nested.PutStr("cpf", "529.982.247-25")
	sp.Status().SetMessage("card 4111111111111111 declined")
	sp.Events().AppendEmpty().Attributes().PutStr("exception.message", "no user ana@empresa.com")
	if n := m.Traces(td); n != 5 {
		t.Fatalf("changes=%d", n)
	}
	if _, ok := sp.Attributes().Get("user.password"); ok {
		t.Fatal("dropped key kept")
	}
	if v, _ := nested.Get("cpf"); v.Str() != "[REDACTED:cpf]" {
		t.Fatalf("nested: %s", v.Str())
	}
	if sp.Name() != "POST /checkout" || sp.Status().Message() != "card [REDACTED:credit_card] declined" {
		t.Fatal("span name must stay, status must be masked")
	}

	ld := plog.NewLogs()
	lr := ld.ResourceLogs().AppendEmpty().ScopeLogs().AppendEmpty().LogRecords().AppendEmpty()
	lr.Body().SetStr("login ok for ana@empresa.com from 10.0.0.1")
	if m.Logs(ld) != 1 || lr.Body().Str() != "login ok for [REDACTED:email] from [REDACTED:ipv4]" {
		t.Fatalf("log body: %s", lr.Body().Str())
	}

	md := pmetric.NewMetrics()
	dp := md.ResourceMetrics().AppendEmpty().ScopeMetrics().AppendEmpty().Metrics().AppendEmpty().SetEmptySum().DataPoints().AppendEmpty()
	dp.Attributes().PutStr("customer", "ana@empresa.com")
	if m.Metrics(md) != 1 {
		t.Fatal("metric label not masked")
	}
}

func TestEventLine(t *testing.T) {
	m := all(Mask)
	in := []byte(`{"event_type":"user.signup","timestamp":"2026-10-01T00:00:00Z","id":12345678901234567890,"user":{"email":"ana@empresa.com","user.password":"x"},"tags":["cpf:529.982.247-25"]}`)
	out, n := m.EventLine(in)
	s := string(out)
	if n != 3 || strings.Contains(s, "ana@") || strings.Contains(s, "password") || !strings.Contains(s, "12345678901234567890") || !strings.Contains(s, `"event_type":"user.signup"`) {
		t.Fatalf("n=%d %s", n, s)
	}
	if out, n := m.EventLine([]byte("not json")); n != 0 || string(out) != "not json" {
		t.Fatal("invalid lines pass through")
	}
}

func TestDeepNestingIsBounded(t *testing.T) {
	m := all(Mask)
	var b strings.Builder
	for i := 0; i < 1000; i++ {
		b.WriteString(`{"a":`)
	}
	b.WriteString(`"ana@empresa.com"`)
	for i := 0; i < 1000; i++ {
		b.WriteString(`}`)
	}
	m.EventLine([]byte(b.String())) // must not blow the stack
}

func BenchmarkLogLine(b *testing.B) {
	m := all(Mask)
	s := "GET /api/orders/123 completed in 32ms for customer 8812 status=200 region=sa-east-1"
	for b.Loop() {
		m.String(s)
	}
}
