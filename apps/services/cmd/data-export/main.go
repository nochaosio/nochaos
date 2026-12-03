// Command data-export copies each organization's logs, metrics, spans and
// events to its own S3-compatible bucket (docs/data-export.md). It reads
// the platform's Kafka topics in its own consumer group, so it never slows
// ingestion, the router or the Flink jobs down.
package main

import "github.com/nochaosio/nochaos/apps/services/pkg/bootstrap"

func main() {
	log := bootstrap.Logger("data-export")
	bootstrap.DataExport(log, bootstrap.Setup(log))
}
