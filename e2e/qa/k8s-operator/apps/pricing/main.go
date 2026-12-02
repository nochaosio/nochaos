// Pricing (Go, net/http) without any OpenTelemetry code: the Operator injects
// the eBPF sidecar (opentelemetry-go-instrumentation) with inject-go.
package main

import (
	"encoding/json"
	"log"
	"net/http"
)

func main() {
	http.HandleFunc("/price", func(w http.ResponseWriter, r *http.Request) {
		sku := r.URL.Query().Get("sku")
		log.Printf("qa-op price sku=%s", sku)
		json.NewEncoder(w).Encode(map[string]any{"sku": sku, "price": 19.9})
	})
	log.Fatal(http.ListenAndServe(":8080", nil))
}
