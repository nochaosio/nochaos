// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package apikeyauthextension // import "github.com/nochaosio/nochaos/editions/collector/extension/apikeyauthextension"

import "strings"

// bearerToken extracts the key from "Bearer <key>". A URL-encoded space is
// accepted because OTEL_EXPORTER_OTLP_HEADERS requires one.
func bearerToken(header string) (string, bool) {
	header = strings.TrimSpace(strings.ReplaceAll(header, "%20", " "))
	scheme, token, found := strings.Cut(header, " ")
	if !found || !strings.EqualFold(scheme, "bearer") {
		return "", false
	}
	token = strings.TrimSpace(token)
	return token, token != ""
}

func headerValue(sources map[string][]string, name string) (string, bool) {
	for k, v := range sources {
		if strings.EqualFold(k, name) && len(v) > 0 {
			return v[0], true
		}
	}
	return "", false
}
