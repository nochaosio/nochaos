// Command mcp is the Model Context Protocol server for AI clients
// (internal/mcp, docs/mcp.md). It holds no state and no credentials: every
// tool call goes to the API with the client's own read-only MCP key.
package main

import (
	"net/http"
	"time"

	"github.com/nochaosio/nochaos/apps/services/internal/env"
	"github.com/nochaosio/nochaos/apps/services/internal/mcp"
	"github.com/nochaosio/nochaos/apps/services/internal/run"
)

func main() {
	log := run.Logger("mcp")
	ctx, cancel := run.Context()
	defer cancel()
	defer run.Trace(ctx, log, "mcp")()
	client := &http.Client{Timeout: 35 * time.Second, Transport: run.Transport(nil)}
	srv := mcp.New(env.String("API_URL", "http://api.oop-platform.svc:8080"), env.String("VERSION", "dev"), client, log)
	if err := run.Serve(ctx, log, env.String("LISTEN", ":8080"), srv.Handler()); err != nil {
		run.Fatal(log, "serve", err)
	}
}
