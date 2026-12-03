// Package notify delivers alert notifications to the channels an account set
// up (docs/notifications.md): Slack and Discord incoming webhooks, and a
// generic HTTPS webhook (a stable JSON body) for anything else: PagerDuty,
// Opsgenie, Teams through a workflow, the account's own automation.
//
// Flow: alerts.Store.Save writes one notification_outbox row per matching
// channel in the same transaction as the state change (Enqueue). The Worker,
// in the alerter, claims due rows with SKIP LOCKED, sends them and retries
// with backoff. The webhook URL is the channel's credential and is stored
// encrypted (Cipher).
package notify

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type Kind string

const (
	Slack   Kind = "slack"
	Discord Kind = "discord"
	Webhook Kind = "webhook"
	Email   Kind = "email"
)

// Event is what a notification says: the rule as it was at the transition.
type Event struct {
	// Transition is firing, resolved, test, and since 042 also nodata, error
	// and still_firing (a reminder while the rule keeps firing). Receivers of
	// the version 1 webhook body should treat unknown values as firing-like.
	Transition  string    `json:"transition"`
	RuleID      string    `json:"rule_id,omitempty"`
	RuleName    string    `json:"rule_name"`
	RuleKind    string    `json:"rule_kind,omitempty"`
	Severity    string    `json:"severity"`
	Environment string    `json:"environment,omitempty"`
	Op          string    `json:"op,omitempty"`
	Threshold   float64   `json:"threshold"`
	WindowS     int       `json:"window_s,omitempty"`
	Value       *float64  `json:"value,omitempty"`
	Message     string    `json:"message,omitempty"`
	At          time.Time `json:"at"`
	Link        string    `json:"link,omitempty"`
	// Since: when the rule started firing (still_firing only).
	Since *time.Time `json:"since,omitempty"`
}

var severityRank = map[string]int{"info": 0, "warning": 1, "critical": 2}

// SeverityRank orders severities; an unknown one counts as info.
func SeverityRank(s string) int { return severityRank[s] }

// ValidSeverity reports whether s is a severity a channel can filter on.
func ValidSeverity(s string) bool { _, ok := severityRank[s]; return ok }

// ---------------------------------------------------------------------------
// Webhook URLs

var (
	slackPath   = regexp.MustCompile(`^/services/[A-Za-z0-9]+/[A-Za-z0-9]+/[A-Za-z0-9]+$`)
	discordPath = regexp.MustCompile(`^/api/webhooks/[0-9]+/[A-Za-z0-9_-]+$`)
)

// ValidateURL accepts only the provider's own webhook host and path shape.
// Nothing else can be reached through a channel, so there is no SSRF to
// guard against (no private IPs, no redirects to follow).
func ValidateURL(kind Kind, raw string) (string, error) {
	switch kind {
	case Webhook:
		return validateWebhook(raw)
	case Email:
		return validateEmail(raw)
	}
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Scheme != "https" || u.User != nil || u.Port() != "" || u.RawQuery != "" || u.Fragment != "" {
		return "", errors.New("the webhook URL must be an https URL from the provider, without query or credentials")
	}
	switch kind {
	case Slack:
		if u.Host != "hooks.slack.com" || !slackPath.MatchString(u.Path) {
			return "", errors.New("a Slack webhook URL looks like https://hooks.slack.com/services/<team>/<bot>/<token>")
		}
	case Discord:
		if (u.Host != "discord.com" && u.Host != "discordapp.com" && u.Host != "ptb.discord.com" && u.Host != "canary.discord.com") || !discordPath.MatchString(u.Path) {
			return "", errors.New("a Discord webhook URL looks like https://discord.com/api/webhooks/<id>/<token>")
		}
	case Webhook:
		return validateWebhook(raw)
	default:
		return "", errors.New("kind must be slack, discord, webhook or email")
	}
	return u.String(), nil
}

// Hint is what the portal shows of a webhook URL: the host and the last 4
// characters of the path. Never of the query: a generic webhook carries its
// secret token there, and the hint would show the end of it.
func Hint(raw string) string {
	if !strings.Contains(raw, "://") && strings.Contains(raw, "@") {
		return emailHint(raw)
	}
	u, err := url.Parse(raw)
	if err != nil || len(raw) < 8 {
		return "****"
	}
	p := strings.TrimRight(u.EscapedPath(), "/")
	if len(p) < 4 {
		return u.Host + "/…"
	}
	return u.Host + "/…" + p[len(p)-4:]
}

// ---------------------------------------------------------------------------
// Encryption of the webhook URLs

// Cipher seals webhook URLs with AES-256-GCM; the tenant and kind are the
// additional data, so a ciphertext copied to another row does not open.
type Cipher struct{ aead cipher.AEAD }

// ErrNoKey means NOTIFY_KEY is not set: channels cannot be created or used.
var ErrNoKey = errors.New("notifications are not configured on this platform (NOTIFY_KEY)")

// NewCipher takes the key as 64 hex characters (32 bytes). An empty key gives
// a nil Cipher, on which every call fails with ErrNoKey.
func NewCipher(hexKey string) (*Cipher, error) {
	if hexKey == "" {
		return nil, nil
	}
	key, err := hex.DecodeString(strings.TrimSpace(hexKey))
	if err != nil || len(key) != 32 {
		return nil, errors.New("NOTIFY_KEY must be 64 hex characters (32 bytes)")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &Cipher{aead: aead}, nil
}

func aad(tenant string, kind Kind) []byte { return []byte(tenant + "\x00" + string(kind)) }

func (c *Cipher) Seal(tenant string, kind Kind, plain string) ([]byte, error) {
	if c == nil {
		return nil, ErrNoKey
	}
	nonce := make([]byte, c.aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	return c.aead.Seal(nonce, nonce, []byte(plain), aad(tenant, kind)), nil
}

func (c *Cipher) Open(tenant string, kind Kind, sealed []byte) (string, error) {
	if c == nil {
		return "", ErrNoKey
	}
	n := c.aead.NonceSize()
	if len(sealed) < n {
		return "", errors.New("sealed URL too short")
	}
	plain, err := c.aead.Open(nil, sealed[:n], sealed[n:], aad(tenant, kind))
	if err != nil {
		return "", errors.New("cannot decrypt the webhook URL (NOTIFY_KEY changed?)")
	}
	return string(plain), nil
}

// ---------------------------------------------------------------------------
// Messages

func title(e Event) string {
	switch e.Transition {
	case "resolved":
		return "Resolved: " + e.RuleName
	case "test":
		return "Test notification from nochaos"
	case "nodata":
		return "No data: " + e.RuleName
	case "error":
		return "Cannot evaluate: " + e.RuleName
	case "still_firing":
		return "Still firing: " + e.RuleName
	}
	return "Firing: " + e.RuleName
}

// longDuration writes how long something lasted, coarse: 45m, 3h, 2d 4h.
func longDuration(d time.Duration) string {
	m := int(d.Round(time.Minute) / time.Minute)
	switch {
	case m < 60:
		return strconv.Itoa(max(m, 1)) + "m"
	case m < 48*60:
		if m%60 == 0 {
			return strconv.Itoa(m/60) + "h"
		}
		return strconv.Itoa(m/60) + "h " + strconv.Itoa(m%60) + "m"
	}
	h := m / 60
	if h%24 == 0 {
		return strconv.Itoa(h/24) + "d"
	}
	return strconv.Itoa(h/24) + "d " + strconv.Itoa(h%24) + "h"
}

// shortDuration writes 300 as 5m and 5400 as 90m, not 1h30m0s.
func shortDuration(sec int) string {
	switch {
	case sec%3600 == 0:
		return strconv.Itoa(sec/3600) + "h"
	case sec%60 == 0:
		return strconv.Itoa(sec/60) + "m"
	}
	return strconv.Itoa(sec) + "s"
}

func formatNum(v float64) string { return strconv.FormatFloat(v, 'g', 6, 64) }

func detail(e Event) string {
	if e.Transition == "test" {
		return "This channel is set up: alerts of the account will arrive here."
	}
	var b strings.Builder
	switch e.Transition {
	case "nodata":
		if e.WindowS > 0 {
			fmt.Fprintf(&b, "No data in the last %s: the source stopped reporting.", shortDuration(e.WindowS))
		} else {
			b.WriteString("No data: the source stopped reporting.")
		}
	case "error":
		b.WriteString("The rule cannot be evaluated.")
	case "still_firing":
		if e.Since != nil && !e.At.IsZero() {
			fmt.Fprintf(&b, "Firing for %s.", longDuration(e.At.Sub(*e.Since)))
		}
	}
	if b.Len() > 0 && (e.Value != nil || e.Message != "") {
		b.WriteString(" ")
	}
	if e.Value != nil {
		fmt.Fprintf(&b, "Value %s", formatNum(*e.Value))
		if e.Op != "" {
			fmt.Fprintf(&b, ", threshold %s %s", e.Op, formatNum(e.Threshold))
		}
		if e.WindowS > 0 {
			fmt.Fprintf(&b, ", window %s", shortDuration(e.WindowS))
		}
		b.WriteString(".")
	}
	if e.Message != "" {
		if b.Len() > 0 && !strings.HasSuffix(b.String(), " ") {
			b.WriteString(" ")
		}
		b.WriteString(e.Message)
	}
	return b.String()
}

func color(e Event) (hexColor string, num int) {
	switch {
	case e.Transition == "resolved":
		return "#2eb67d", 0x2eb67d
	case e.Transition == "test":
		return "#4a90d9", 0x4a90d9
	case e.Transition == "nodata" || e.Transition == "error":
		return "#868e96", 0x868e96
	case e.Severity == "critical":
		return "#e01e5a", 0xe01e5a
	case e.Severity == "warning":
		return "#ecb22e", 0xecb22e
	}
	return "#4a90d9", 0x4a90d9
}

// slackEscape keeps user text from becoming Slack mentions or links.
func slackEscape(s string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;").Replace(s)
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "…"
}

// Body is the JSON the provider's webhook expects.
func Body(kind Kind, e Event) ([]byte, error) {
	hexColor, num := color(e)
	env := e.Environment
	if env == "" {
		env = "all"
	}
	switch kind {
	case Slack:
		head := "*" + slackEscape(truncate(title(e), 200)) + "*"
		if e.Link != "" {
			head = "*<" + e.Link + "|" + slackEscape(truncate(title(e), 200)) + ">*"
		}
		text := head
		if d := detail(e); d != "" {
			text += "\n" + slackEscape(truncate(d, 1500))
		}
		fields := []map[string]any{}
		if e.Transition != "test" {
			fields = append(fields,
				map[string]any{"title": "Severity", "value": e.Severity, "short": true},
				map[string]any{"title": "Environment", "value": slackEscape(env), "short": true})
		}
		return json.Marshal(map[string]any{
			"text": slackEscape(truncate(title(e), 200)),
			"attachments": []map[string]any{{
				"color": hexColor, "mrkdwn_in": []string{"text"}, "text": text, "fields": fields,
				"footer": "nochaos", "ts": e.At.Unix(),
			}},
		})
	case Discord:
		embed := map[string]any{
			"title": truncate(title(e), 250), "description": truncate(detail(e), 2000), "color": num,
			"timestamp": e.At.UTC().Format(time.RFC3339), "footer": map[string]any{"text": "nochaos"},
		}
		if e.Link != "" {
			embed["url"] = e.Link
		}
		if e.Transition != "test" {
			embed["fields"] = []map[string]any{
				{"name": "Severity", "value": e.Severity, "inline": true},
				{"name": "Environment", "value": truncate(env, 200), "inline": true},
			}
		}
		// allowed_mentions empty: text from the account never pings @everyone.
		return json.Marshal(map[string]any{"username": "nochaos", "embeds": []any{embed}, "allowed_mentions": map[string]any{"parse": []string{}}})
	case Webhook:
		return json.Marshal(WebhookBody{Version: 1, Source: "nochaos", Title: title(e), Text: detail(e), Event: e})
	}
	return nil, fmt.Errorf("unknown channel kind %q", kind)
}

// ---------------------------------------------------------------------------
// Sending

// SendError says whether a failed send is worth retrying.
type SendError struct {
	Status     int
	Permanent  bool
	RetryAfter time.Duration
	Msg        string
}

func (e *SendError) Error() string { return e.Msg }

// Client posts to the webhooks: short timeout, no redirects (the providers
// never redirect a webhook; following one would leave the allowed hosts).
var Client = &http.Client{
	Timeout:       5 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// Send delivers one event to a webhook URL (already validated and decrypted).
func Send(ctx context.Context, kind Kind, webhook string, e Event) error {
	if kind == Email {
		return sendEmail(ctx, webhook, e)
	}
	client := Client
	if kind == Webhook {
		client = WebhookClient
	}
	body, err := Body(kind, e)
	if err != nil {
		return &SendError{Permanent: true, Msg: err.Error()}
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, webhook, bytes.NewReader(body))
	if err != nil {
		return &SendError{Permanent: true, Msg: err.Error()}
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "nochaos-notify/1")
	resp, err := client.Do(req)
	if err != nil {
		return &SendError{Msg: "send: " + sendErrorText(err)}
	}
	defer resp.Body.Close()
	snippet, _ := io.ReadAll(io.LimitReader(resp.Body, 300))
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		return nil
	}
	se := &SendError{Status: resp.StatusCode, Msg: fmt.Sprintf("%s answered %d: %s", kind, resp.StatusCode, strings.TrimSpace(string(snippet)))}
	switch {
	case resp.StatusCode == http.StatusTooManyRequests:
		if s, err := strconv.ParseFloat(resp.Header.Get("Retry-After"), 64); err == nil && s > 0 {
			se.RetryAfter = time.Duration(s * float64(time.Second))
		}
	case resp.StatusCode >= 500:
	default:
		// 4xx: the webhook was deleted, revoked or refused the payload.
		se.Permanent = true
	}
	return se
}

// sendErrorText is a network error without the URL it was sent to: a
// webhook URL is the secret itself (Slack, Discord, PagerDuty), and the error
// is stored in last_error, which every member of the account can read.
func sendErrorText(err error) string {
	var ue *url.Error
	if errors.As(err, &ue) && ue.Err != nil {
		return ue.Err.Error()
	}
	return err.Error()
}
