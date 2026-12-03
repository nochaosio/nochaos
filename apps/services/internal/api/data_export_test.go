package api

import (
	"testing"

	"github.com/nochaosio/nochaos/apps/services/internal/store"
)

// The destination names a bucket and a key id: only admins see or change it.
func TestDataExportRoutesNeedAdmin(t *testing.T) {
	for _, c := range [][2]string{{"GET", "/api/data-export"}, {"PUT", "/api/data-export"}, {"DELETE", "/api/data-export"}, {"POST", "/api/data-export/test"}} {
		if got := requiredRole(c[0], c[1]); got != store.RoleAdmin {
			t.Errorf("%s %s needs %s, want admin", c[0], c[1], got)
		}
	}
}
