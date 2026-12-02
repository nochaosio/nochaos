package httpkit

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestWriteError(t *testing.T) {
	rec := httptest.NewRecorder()
	WriteError(rec, http.StatusTeapot, "nope")
	if rec.Code != http.StatusTeapot || rec.Body.String() != "{\"error\":\"nope\"}\n" {
		t.Fatalf("%d %q", rec.Code, rec.Body)
	}
	for k, v := range map[string]string{"Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"} {
		if got := rec.Header().Get(k); got != v {
			t.Errorf("%s = %q, want %q", k, got, v)
		}
	}
}

func TestReadJSON(t *testing.T) {
	var v struct{ A int }
	ok := httptest.NewRequest("POST", "/", strings.NewReader(`{"A":1}`))
	if err := ReadJSON(ok, &v); err != nil || v.A != 1 {
		t.Fatalf("%v %v", err, v)
	}
	for _, body := range []string{`{"B":1}`, `{`, `{"A":"` + strings.Repeat("x", MaxBody) + `"}`} {
		r := httptest.NewRequest("POST", "/", strings.NewReader(body))
		if err := ReadJSON(r, &v); err == nil || err.Error() != "invalid JSON body" {
			t.Errorf("%.20s: %v", body, err)
		}
	}
}
