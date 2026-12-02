// Package edition holds the extension points that separate the community
// edition of nochaos from the managed cloud service (docs/editions.md).
//
// The community edition is one installation for one organization: users
// with roles, many environments, one fixed stack of stores. Another edition
// changes what an organization may use, how its stores are made and who may
// create one by implementing the interfaces of this package (Limits,
// Provisioner, Catalog, Accounts, Admission) and handing them to the server
// bootstrap (package bootstrap), never by editing the platform.
//
// This package is public on purpose: Go forbids importing internal/ from
// another module, and other editions build their own binaries on top of
// this one. It must not import anything under internal/.
package edition

import (
	"fmt"
	"os"
	"strings"
)

// Edition is what an installation is: community (the default) or cloud.
type Edition string

const (
	// Community is one organization on fixed stores.
	Community Edition = "community"
	// Cloud is the managed service: many organizations, each with its own
	// stores, built outside this repository.
	Cloud Edition = "cloud"
)

// Parse reads an EDITION value. Empty is Community.
func Parse(v string) (Edition, error) {
	switch Edition(strings.ToLower(strings.TrimSpace(v))) {
	case "", Community:
		return Community, nil
	case Cloud:
		return Cloud, nil
	}
	return "", fmt.Errorf("EDITION must be %q or %q, got %q", Community, Cloud, v)
}

// FromEnv reads EDITION from the environment (empty: Community).
func FromEnv() (Edition, error) { return Parse(os.Getenv("EDITION")) }

// Normalize maps the zero value to Community.
func (e Edition) Normalize() Edition {
	if e == "" {
		return Community
	}
	return e
}

// IsCloud reports whether this is the managed service.
func (e Edition) IsCloud() bool { return e == Cloud }

// IsCommunity reports whether this is the community edition (the zero value too).
func (e Edition) IsCommunity() bool { return e.Normalize() == Community }

func (e Edition) String() string { return string(e.Normalize()) }
