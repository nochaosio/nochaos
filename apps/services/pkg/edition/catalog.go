package edition

import (
	"github.com/nochaosio/nochaos/apps/services/pkg/signals"
)

// CommunityPlan is the plan id every organization of the community edition
// stores (tenants.plan_id). It carries no limit: NoLimits ignores it.
const CommunityPlan = "community"

// Catalog names the plan a new organization stores (tenants.plan_id), the
// id Limits later receives in Account.Plan. The platform never reads a
// plan's numbers, only Limits; what a plan is belongs to the edition.
type Catalog interface {
	// DefaultPlan is the plan a new organization of the kind starts on.
	DefaultPlan(kind signals.Kind) string
}

// NoCatalog is the community Catalog: one plan, CommunityPlan.
type NoCatalog struct{}

// DefaultPlan implements Catalog.
func (NoCatalog) DefaultPlan(signals.Kind) string { return CommunityPlan }

// CatalogOf returns c, or NoCatalog when c is nil.
func CatalogOf(c Catalog) Catalog {
	if c == nil {
		return NoCatalog{}
	}
	return c
}
