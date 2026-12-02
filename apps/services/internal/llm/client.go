package llm

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// Client runs LogsQL against a tenant's VictoriaTraces.
type Client struct {
	HTTP *http.Client
	// URL is the tenant's traces base URL (backends.Traces in production).
	URL func(tenant string) string
}

// Row is one result row; stats values arrive as strings.
type Row map[string]string

// ErrTooBroad is the store refusing a query for memory: the window or the
// grouping holds too much data.
var ErrTooBroad = errors.New("the query matches too much data: pick a shorter range or a service")

// StatusError is any other non-200 answer.
type StatusError struct {
	Code int
	Msg  string
}

func (e *StatusError) Error() string {
	return fmt.Sprintf("traces store answered %d: %s", e.Code, e.Msg)
}

const maxRows = 20000

// Query runs q over [start, end) and returns at most limit rows (0: maxRows).
func (c *Client) Query(ctx context.Context, tenant, query string, start, end time.Time, limit int) ([]Row, error) {
	if limit <= 0 || limit > maxRows {
		limit = maxRows
	}
	params := url.Values{"query": {query}, "start": {start.UTC().Format(time.RFC3339Nano)}, "end": {end.UTC().Format(time.RFC3339Nano)}, "limit": {strconv.Itoa(limit)}}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.URL(tenant)+"/select/logsql/query", strings.NewReader(params.Encode()))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<10))
		if bytes.Contains(body, []byte("of memory")) && bytes.Contains(body, []byte("requires more than")) {
			return nil, ErrTooBroad
		}
		return nil, &StatusError{Code: resp.StatusCode, Msg: strings.TrimSpace(string(body))}
	}
	rows := []Row{}
	sc := bufio.NewScanner(io.LimitReader(resp.Body, 64<<20))
	sc.Buffer(make([]byte, 64<<10), 4<<20)
	for sc.Scan() && len(rows) < limit {
		var raw map[string]any
		if json.Unmarshal(sc.Bytes(), &raw) != nil {
			continue
		}
		r := make(Row, len(raw))
		for k, v := range raw {
			r[k] = fmt.Sprint(v)
		}
		rows = append(rows, r)
	}
	return rows, sc.Err()
}

func num(r Row, k string) float64 {
	v, err := strconv.ParseFloat(r[k], 64)
	if err != nil || v != v { // NaN
		return 0
	}
	return v
}

// first returns the first of the summed fields t<i> with data.
func first(r Row, idx []int) float64 {
	for _, i := range idx {
		if v := num(r, "t"+strconv.Itoa(i)); v > 0 {
			return v
		}
	}
	return 0
}

var (
	idxIn, idxOut, idxRead, idxWrite = ranges()
)

func ranges() (in, out, read, write []int) {
	n := 0
	take := func(k int) []int {
		s := make([]int, k)
		for i := range s {
			s[i] = n
			n++
		}
		return s
	}
	in = take(len(inputFields))
	out = take(len(outputFields))
	read = take(len(cacheReadFields))
	write = take(len(cacheWriteFields))
	return
}

// tokensOf reads the token sums of a row written by sums().
func tokensOf(r Row) Tokens {
	return Tokens{Input: first(r, idxIn), Output: first(r, idxOut), CacheRead: first(r, idxRead), CacheWrite: first(r, idxWrite)}
}

// modelOf picks the model of a row: the response model (what actually
// answered) before the request model.
func modelOf(r Row) string {
	if m := r[fRespModel]; m != "" {
		return m
	}
	return r[fReqModel]
}

func providerOf(r Row) string {
	if p := r[fProvider]; p != "" {
		return p
	}
	return r[fSystem]
}
