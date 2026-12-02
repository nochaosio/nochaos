// Command rum-collector ingests browser sessions (rrweb batches with Web
// Vitals) from the SDK on the ingest host, behind Envoy and authz like the
// OTLP gateways. Chunks go to object storage, aggregates to PostgreSQL.
package main

import "github.com/nochaosio/nochaos/apps/services/pkg/bootstrap"

func main() {
	log := bootstrap.Logger("rum-collector")
	bootstrap.RUMCollector(log, bootstrap.Setup(log))
}
