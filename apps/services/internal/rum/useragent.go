package rum

import (
	"strings"

	"github.com/mileusna/useragent"
)

// UserAgentInfo is the parsed, normalised client environment.
type UserAgentInfo struct {
	Browser        string
	BrowserVersion string
	OS             string
	OSVersion      string
	DeviceType     DeviceType
}

// ParseUserAgent derives browser, OS and device from a user-agent string.
//
// Done server side rather than trusting SDK-reported values so the facets
// stay meaningful: a client could otherwise claim any browser it liked, and
// one buggy SDK release would corrupt every breakdown. Only the major
// version is kept: Chrome ships a new minor weekly, and a facet with 400
// distinct versions is a facet nobody can use.
func ParseUserAgent(raw string) UserAgentInfo {
	if strings.TrimSpace(raw) == "" {
		return UserAgentInfo{Browser: "Unknown", OS: "Unknown", DeviceType: DeviceUnknown}
	}
	ua := useragent.Parse(raw)
	info := UserAgentInfo{Browser: ua.Name, BrowserVersion: majorVersion(ua.Version), OS: ua.OS, OSVersion: majorVersion(ua.OSVersion)}
	switch {
	case ua.Bot:
		info.DeviceType = DeviceBot
	case ua.Tablet:
		info.DeviceType = DeviceTablet
	case ua.Mobile:
		info.DeviceType = DeviceMobile
	case ua.Desktop:
		info.DeviceType = DeviceDesktop
	default:
		info.DeviceType = DeviceUnknown
	}
	if info.Browser == "" {
		info.Browser = "Unknown"
	}
	if info.OS == "" {
		info.OS = "Unknown"
	}
	return info
}

func majorVersion(v string) string {
	if i := strings.IndexByte(v, '.'); i > 0 {
		return v[:i]
	}
	return v
}

// CountryFromHeaders extracts a country code from the headers a CDN edge
// adds. The platform ships no GeoIP database: bundling one means a licence,
// a multi-megabyte blob and a refresh pipeline, for data every CDN in front
// of the ingest host already provides. Without an edge the country is empty
// and the UI simply does not offer the facet.
func CountryFromHeaders(get func(string) string) string {
	for _, h := range []string{"CF-IPCountry", "X-Vercel-IP-Country", "Fastly-Client-Country", "X-Geo-Country", "X-Country-Code"} {
		if v := strings.TrimSpace(get(h)); v != "" && v != "XX" && len(v) <= 3 {
			return strings.ToUpper(v)
		}
	}
	return ""
}
