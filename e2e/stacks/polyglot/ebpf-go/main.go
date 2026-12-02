// ebpf-go: a plain Go HTTP service with NO OpenTelemetry code or agent.
// Only OBI (OpenTelemetry eBPF Instrumentation) observes it, from the kernel.
// GET /quote calls ebpf-py; /fail answers 500; latency is deterministic per
// path so the test can compare the eBPF-measured numbers with the truth.
package main

import (
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"time"
)

func main() {
	upstream := os.Getenv("UPSTREAM")
	if upstream == "" {
		upstream = "http://ebpf-py:9102"
	}
	client := &http.Client{Timeout: 5 * time.Second}
	http.HandleFunc("GET /quote", func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(40 * time.Millisecond)
		resp, err := client.Get(upstream + "/rate")
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadGateway)
			return
		}
		defer resp.Body.Close()
		b, _ := io.ReadAll(resp.Body)
		fmt.Fprintf(w, `{"quote":%s}`, b)
	})
	http.HandleFunc("GET /fail", func(w http.ResponseWriter, _ *http.Request) {
		time.Sleep(10 * time.Millisecond)
		http.Error(w, "boom", http.StatusInternalServerError)
	})
	http.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, "ok") })
	log.Fatal(http.ListenAndServe(":9101", nil))
}
