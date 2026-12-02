// Package httpkit holds the JSON response and request helpers the HTTP
// services share (api, rum-collector), so every service answers with the
// same headers and error shape: {"error": "..."}.
package httpkit

import (
	"encoding/json"
	"errors"
	"net/http"
)

// MaxBody is the largest JSON request body ReadJSON accepts.
const MaxBody = 1 << 20

// WriteJSON answers v as JSON with code, never cached and never sniffed.
func WriteJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

// WriteError answers {"error": msg} with code.
func WriteError(w http.ResponseWriter, code int, msg string) {
	WriteJSON(w, code, map[string]string{"error": msg})
}

// ReadJSON decodes a request body of at most MaxBody bytes into v, rejecting
// unknown fields. Every failure is the same "invalid JSON body" error, safe
// to show the caller.
func ReadJSON(r *http.Request, v any) error {
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, MaxBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return errors.New("invalid JSON body")
	}
	return nil
}
