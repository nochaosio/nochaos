package authz

import (
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"

	"bytes"
	"compress/gzip"
	"encoding/binary"
	"errors"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"

	"go.opentelemetry.io/collector/pdata/plog"
)

func TestMeterEquivalentTransports(t *testing.T) {
	data := plog.NewLogs()
	rs := data.ResourceLogs().AppendEmpty()
	rs.Resource().Attributes().PutStr("tenant.id", "ignored")
	rs.Resource().Attributes().PutStr("deployment.environment.name", "ignored")
	rs.ScopeLogs().AppendEmpty().LogRecords().AppendEmpty().Body().SetStr("hello")
	pb, _ := (&plog.ProtoMarshaler{}).MarshalLogs(data)
	js, _ := (&plog.JSONMarshaler{}).MarshalLogs(data)
	stripped := plog.NewLogs()
	data.CopyTo(stripped)
	stripRouting(stripped.ResourceLogs().At(0).Resource().Attributes())
	want := int64((&plog.ProtoMarshaler{}).LogsSize(stripped))
	var gz bytes.Buffer
	w := gzip.NewWriter(&gz)
	w.Write(pb)
	w.Close()
	frame := make([]byte, 5)
	binary.BigEndian.PutUint32(frame[1:], uint32(len(pb)))
	frame = append(frame, pb...)
	compressed := make([]byte, 5)
	compressed[0] = 1
	binary.BigEndian.PutUint32(compressed[1:], uint32(gz.Len()))
	compressed = append(compressed, gz.Bytes()...)
	for _, tc := range []struct {
		ct, enc, grpc string
		body          []byte
	}{{"application/x-protobuf", "", "", pb}, {"application/json", "", "", js}, {"application/x-protobuf", "gzip", "", gz.Bytes()}, {"application/grpc", "", "", frame}, {"application/grpc", "", "gzip", compressed}} {
		r := httptest.NewRequest("POST", "/v1/logs", bytes.NewReader(tc.body))
		r.Header.Set("Content-Type", tc.ct)
		r.Header.Set("Content-Encoding", tc.enc)
		r.Header.Set("Grpc-Encoding", tc.grpc)
		got, err := meteredAmount(r, signals.Logs)
		if err != nil || got != want {
			t.Fatal(tc.ct, got, want, err)
		}
	}
}
func TestMeterRejectsInvalidInput(t *testing.T) {
	for _, tc := range []struct {
		ct, body string
		signal   signals.Signal
	}{{"application/grpc", "broken", signals.Logs}, {"application/json", "[1,2]", signals.Events}, {"application/json", "broken", signals.Metrics}, {"application/x-protobuf", "broken", signals.Traces}} {
		r := httptest.NewRequest("POST", "/", bytes.NewBufferString(tc.body))
		r.Header.Set("Content-Type", tc.ct)
		if _, err := meteredAmount(r, tc.signal); err == nil {
			t.Fatal("accepted", tc)
		}
	}
}
func TestMeterEventsNDJSON(t *testing.T) {
	// The Get started snippet sends two events as NDJSON; routing keys are not billed.
	one := `{"event_type":"signup","plan":"pro"}`
	routed := `{"event_type":"signup","plan":"pro","x-tenant-id":"abcdefgh","timestamp":"2026-10-27T00:00:00Z"}`
	for _, tc := range []struct {
		ct, body string
		want     int64
	}{
		{"application/json", one, int64(len(one))},
		{"application/x-ndjson", one + "\n" + routed + "\n", 2 * int64(len(one))},
		{"application/x-ndjson", one + "\r\n\n" + one + "\n" + one, 3 * int64(len(one))},
	} {
		r := httptest.NewRequest("POST", "/v1/events", bytes.NewBufferString(tc.body))
		r.Header.Set("Content-Type", tc.ct)
		got, err := meteredAmount(r, signals.Events)
		if err != nil || got != tc.want {
			t.Fatal(tc.body, got, tc.want, err)
		}
	}
	for _, body := range []string{"", "\n", one + "\n[1,2]", one + "\nbroken", one + "\nnull", `{"big":"` + strings.Repeat("x", 1<<20) + `"}`} {
		r := httptest.NewRequest("POST", "/v1/events", bytes.NewBufferString(body))
		r.Header.Set("Content-Type", "application/x-ndjson")
		if _, err := meteredAmount(r, signals.Events); err == nil {
			t.Fatalf("accepted %.40q", body)
		}
	}
}

// One business event with thousands of fields is refused: each field path is
// a sub-column of the JSON column it is stored in.
func TestMeterRefusesAnEventWithTooManyFields(t *testing.T) {
	wide := func(n int) string {
		var b strings.Builder
		b.WriteString(`{"event_type":"x"`)
		for i := 1; i < n; i++ {
			fmt.Fprintf(&b, `,"k%d":%d`, i, i)
		}
		b.WriteString("}")
		return b.String()
	}
	for _, c := range []struct {
		name, body string
		ok         bool
	}{
		{"at the limit", wide(maxEventFields), true},
		{"one over", wide(maxEventFields + 1), false},
		{"5,000 fields", wide(5000), false},
		{"nested fields count too", `{"event_type":"x","a":{` + strings.TrimPrefix(strings.TrimSuffix(wide(maxEventFields), "}"), `{"event_type":"x",`) + `}}`, false},
		{"colons inside strings do not count", `{"event_type":"x","url":"` + strings.Repeat("a:b:", 2000) + `"}`, true},
		{"a normal line after a wide one", `{"event_type":"ok"}` + "\n" + wide(5000), false},
	} {
		_, err := meteredBytes([]byte(c.body), "application/x-ndjson", "", signals.Events)
		var lim limitError
		if c.ok && err != nil {
			t.Errorf("%s: refused: %v", c.name, err)
		}
		if !c.ok && (!errors.As(err, &lim) || lim.Rule != "event_fields") {
			t.Errorf("%s: want the event_fields limit, got %v", c.name, err)
		}
	}
}
