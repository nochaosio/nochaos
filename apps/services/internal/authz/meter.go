package authz

import (
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"

	"bytes"
	"compress/gzip"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"

	"go.opentelemetry.io/collector/pdata/pcommon"
	"go.opentelemetry.io/collector/pdata/plog"
	"go.opentelemetry.io/collector/pdata/pmetric"
	"go.opentelemetry.io/collector/pdata/ptrace"
)

func decoded(body io.Reader, encoding string) ([]byte, error) {
	switch strings.ToLower(encoding) {
	case "", "identity":
	case "gzip":
		gz, err := gzip.NewReader(body)
		if err != nil {
			return nil, err
		}
		defer gz.Close()
		body = gz
	default:
		return nil, fmt.Errorf("unsupported compression")
	}
	b, err := io.ReadAll(io.LimitReader(body, (32<<20)+1))
	if len(b) > 32<<20 {
		return nil, fmt.Errorf("decoded payload too large")
	}
	return b, err
}
func stripRouting(a pcommon.Map) { a.Remove("tenant.id"); a.Remove("deployment.environment.name") }

// meteredAmount normalizes HTTP JSON/protobuf and unary gRPC to OTLP protobuf.
// A payload over the ingestion limits (limits.go) fails with a limitError.
func meteredAmount(r *http.Request, signal signals.Signal) (int64, error) {
	b, err := decoded(r.Body, r.Header.Get("Content-Encoding"))
	if err != nil {
		return 0, err
	}
	return meteredBytes(b, r.Header.Get("Content-Type"), r.Header.Get("Grpc-Encoding"), signal)
}

// meteredBytes is meteredAmount on an already decoded (Content-Encoding) body.
func meteredBytes(b []byte, ct, grpcEncoding string, signal signals.Signal) (int64, error) {
	var err error
	if strings.HasPrefix(ct, "application/grpc") {
		if len(b) < 5 || int(binary.BigEndian.Uint32(b[1:5])) != len(b)-5 || b[0] > 1 {
			return 0, fmt.Errorf("invalid unary gRPC frame")
		}
		compressed := b[0] == 1
		b = b[5:]
		if compressed {
			if grpcEncoding != "gzip" {
				return 0, fmt.Errorf("unsupported gRPC compression")
			}
			b, err = decoded(bytes.NewReader(b), grpcEncoding)
			if err != nil {
				return 0, err
			}
		}
	}
	isJSON := strings.HasPrefix(ct, "application/json")
	// Bound the nesting before the recursive unmarshal (limits.go).
	if signal == signals.Logs || signal == signals.Traces || signal == signals.Metrics {
		if isJSON {
			err = scanJSON(b)
		} else {
			err = scanProto(b, map[signals.Signal]pbMsg{signals.Logs: pbLogsReq, signals.Traces: pbTracesReq, signals.Metrics: pbMetricsReq}[signal])
		}
		if err != nil {
			return 0, err
		}
	}
	switch signal {
	case signals.Logs:
		var data plog.Logs
		if isJSON {
			data, err = (&plog.JSONUnmarshaler{}).UnmarshalLogs(b)
		} else {
			data, err = (&plog.ProtoUnmarshaler{}).UnmarshalLogs(b)
		}
		if err != nil {
			return 0, err
		}
		if err := checkLogs(data); err != nil {
			return 0, err
		}
		rs := data.ResourceLogs()
		for i := 0; i < rs.Len(); i++ {
			stripRouting(rs.At(i).Resource().Attributes())
		}
		return int64((&plog.ProtoMarshaler{}).LogsSize(data)), nil
	case signals.Traces:
		var data ptrace.Traces
		if isJSON {
			data, err = (&ptrace.JSONUnmarshaler{}).UnmarshalTraces(b)
		} else {
			data, err = (&ptrace.ProtoUnmarshaler{}).UnmarshalTraces(b)
		}
		if err != nil {
			return 0, err
		}
		if err := checkTraces(data); err != nil {
			return 0, err
		}
		rs := data.ResourceSpans()
		for i := 0; i < rs.Len(); i++ {
			stripRouting(rs.At(i).Resource().Attributes())
		}
		return int64((&ptrace.ProtoMarshaler{}).TracesSize(data)), nil
	case signals.Metrics:
		var data pmetric.Metrics
		if isJSON {
			data, err = (&pmetric.JSONUnmarshaler{}).UnmarshalMetrics(b)
		} else {
			data, err = (&pmetric.ProtoUnmarshaler{}).UnmarshalMetrics(b)
		}
		if err != nil {
			return 0, err
		}
		if err := checkMetrics(data); err != nil {
			return 0, err
		}
		return int64(data.DataPointCount()), nil
	case signals.Events:
		// The body is one JSON object or NDJSON (one object per line), as the
		// Vector gateway accepts; each event is metered and limited on its own.
		var total int64
		dec := json.NewDecoder(bytes.NewReader(b))
		for {
			var event map[string]json.RawMessage
			if err = dec.Decode(&event); errors.Is(err, io.EOF) {
				break
			}
			if err != nil || event == nil {
				return 0, fmt.Errorf("event must be a JSON object")
			}
			for _, k := range []string{"x-tenant-id", "x-oop-env", "path", "source_type", "timestamp"} {
				delete(event, k)
			}
			out, err := json.Marshal(event)
			if err != nil {
				return 0, err
			}
			if len(out) > 1<<20 {
				return 0, fmt.Errorf("event exceeds 1 MiB")
			}
			if n := jsonFields(out); n > maxEventFields {
				return 0, limitError{"event_fields", fmt.Sprintf("event with %d fields, at most %d", n, maxEventFields)}
			}
			total += int64(len(out))
		}
		if total == 0 {
			return 0, fmt.Errorf("event must be a JSON object")
		}
		return total, nil
	default:
		return 0, fmt.Errorf("unsupported signal")
	}
}
