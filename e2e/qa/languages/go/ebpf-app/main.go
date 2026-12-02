// App Go SEM nenhuma linha de OpenTelemetry: o Beyla (eBPF) observa o
// processo pelo kernel. Logs só no stdout (o Beyla não exporta logs).
package main

import (
	"log"
	"net/http"
)

func main() {
	client := &http.Client{}
	http.HandleFunc("GET /work", func(w http.ResponseWriter, r *http.Request) {
		req, _ := http.NewRequestWithContext(r.Context(), http.MethodGet, "http://qa-langs-downstream/", nil)
		if resp, err := client.Do(req); err == nil {
			resp.Body.Close()
		}
		log.Printf("qa-work ok i=%s", r.URL.Query().Get("i"))
		w.Write([]byte(`{"ok":true}`))
	})
	http.HandleFunc("GET /error", func(w http.ResponseWriter, r *http.Request) {
		log.Printf("qa-work failed i=%s", r.URL.Query().Get("i"))
		http.Error(w, "qa boom go-ebpf", http.StatusInternalServerError)
	})
	log.Fatal(http.ListenAndServe(":8080", nil))
}
