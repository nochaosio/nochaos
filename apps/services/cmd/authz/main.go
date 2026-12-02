// Command authz is Envoy's HTTP ext_authz for the ingestion path. It starts
// in pkg/bootstrap with the edition read from the environment.
package main

import (
	"github.com/nochaosio/nochaos/apps/services/internal/run"
	"github.com/nochaosio/nochaos/apps/services/pkg/bootstrap"
)

func main() {
	log := run.Logger("authz")
	bootstrap.Authz(log, bootstrap.Setup(log))
}
