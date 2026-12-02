package notify

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// The transitions added for issue #94: title, text and color on every
// provider, and the webhook body stays version 1 with additive fields.
func TestNewTransitions(t *testing.T) {
	at := time.Date(2026, 11, 22, 12, 0, 0, 0, time.UTC)
	since := at.Add(-(2*time.Hour + 30*time.Minute))
	v := 0.3
	cases := []struct {
		e            Event
		title, text  string
		color        int
		absentInText string
	}{
		{Event{Transition: "nodata", RuleName: "checkout", Severity: "critical", WindowS: 300, At: at},
			"No data: checkout", "No data in the last 5m: the source stopped reporting.", 0x868e96, "Value"},
		{Event{Transition: "nodata", RuleName: "checkout", Severity: "critical", At: at},
			"No data: checkout", "No data: the source stopped reporting.", 0x868e96, "Value"},
		{Event{Transition: "error", RuleName: "checkout", Severity: "warning", Message: "backend unreachable", At: at},
			"Cannot evaluate: checkout", "The rule cannot be evaluated. backend unreachable", 0x868e96, "Value"},
		{Event{Transition: "still_firing", RuleName: "checkout", Severity: "critical", Op: ">", Threshold: 0.05, WindowS: 300, Value: &v, Since: &since, At: at},
			"Still firing: checkout", "Firing for 2h 30m. Value 0.3, threshold > 0.05, window 5m.", 0xe01e5a, ""},
		{Event{Transition: "firing", RuleName: "slo", Severity: "critical", Op: ">=", Threshold: 1, Value: &v, Message: "Burn rate 20 over 1h.", At: at},
			"Firing: slo", "Value 0.3, threshold >= 1. Burn rate 20 over 1h.", 0xe01e5a, "window"},
	}
	for _, tc := range cases {
		if got := title(tc.e); got != tc.title {
			t.Errorf("title %q, want %q", got, tc.title)
		}
		if got := detail(tc.e); got != tc.text {
			t.Errorf("%s text %q, want %q", tc.e.Transition, got, tc.text)
		}
		if _, n := color(tc.e); n != tc.color {
			t.Errorf("%s color %x, want %x", tc.e.Transition, n, tc.color)
		}
		if tc.absentInText != "" && strings.Contains(detail(tc.e), tc.absentInText) {
			t.Errorf("%s text has %q", tc.e.Transition, tc.absentInText)
		}
		for _, k := range []Kind{Slack, Discord, Webhook} {
			if _, err := Body(k, tc.e); err != nil {
				t.Errorf("%s %s: %v", k, tc.e.Transition, err)
			}
		}
		subject, body := emailMessage(tc.e)
		if !strings.Contains(subject, tc.title) || !strings.Contains(body, tc.text) {
			t.Errorf("email %q %q", subject, body)
		}
	}

	b, err := Body(Webhook, cases[3].e)
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	if err := json.Unmarshal(b, &got); err != nil {
		t.Fatal(err)
	}
	ev := got["event"].(map[string]any)
	if got["version"] != float64(1) || ev["transition"] != "still_firing" || ev["since"] != since.Format(time.RFC3339) {
		t.Fatalf("webhook body: %s", b)
	}
	// Firing keeps the exact version 1 shape: no new key appears on it.
	b, _ = Body(Webhook, event())
	if strings.Contains(string(b), `"since"`) {
		t.Fatalf("since leaked into a firing body: %s", b)
	}
}

func TestLongDuration(t *testing.T) {
	for d, want := range map[time.Duration]string{
		10 * time.Second:              "1m",
		45 * time.Minute:              "45m",
		time.Hour:                     "1h",
		2*time.Hour + 30*time.Minute:  "2h 30m",
		47 * time.Hour:                "47h",
		48 * time.Hour:                "2d",
		52*time.Hour + 10*time.Minute: "2d 4h",
		7 * 24 * time.Hour:            "7d",
	} {
		if got := longDuration(d); got != want {
			t.Errorf("%s: %q, want %q", d, got, want)
		}
	}
}
