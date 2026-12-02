// Command api is the control plane API and portal BFF.
//
// The edition (EDITION: community by default, or cloud) and its extension
// points are read from the environment; the server itself starts in
// pkg/bootstrap, which another edition reuses with its own extensions.
package main

import (
	"github.com/nochaosio/nochaos/apps/services/internal/run"
	"github.com/nochaosio/nochaos/apps/services/pkg/bootstrap"
)

func main() {
	log := run.Logger("api")
	bootstrap.API(log, bootstrap.Setup(log))
}
