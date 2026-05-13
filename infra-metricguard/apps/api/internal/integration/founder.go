package integration

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"
)

// FounderAlerts sends fire-and-forget notifications to the founder's private Slack channel.
type FounderAlerts struct {
	webhookURL string
	log        *slog.Logger
	client     *http.Client
}

// NewFounderAlerts creates a new FounderAlerts. Safe to call with empty webhookURL.
func NewFounderAlerts(webhookURL string, log *slog.Logger) *FounderAlerts {
	return &FounderAlerts{
		webhookURL: webhookURL,
		log:        log,
		client:     &http.Client{Timeout: 10 * time.Second},
	}
}

// slackEscape neutralises Slack-mrkdwn link / mention syntax that the
// Slack API still interprets inside backticked spans. Prevents an
// unauth attacker who reaches the unauth provision path from injecting
// a clickable phishing link into the founder's Slack feed (G3-13).
func slackEscape(s string) string {
	r := strings.NewReplacer(
		"<", "&lt;",
		">", "&gt;",
		"|", "&#124;",
		"`", "'",
	)
	return r.Replace(s)
}

// NotifyNewOrg sends a Slack message when a new organization is
// provisioned. Accepts a parent context so the caller controls the
// outbound HTTP budget — a slow Slack webhook does not pin a goroutine
// past the provided deadline (G3-09).
func (f *FounderAlerts) NotifyNewOrg(ctx context.Context, orgID string) {
	f.sendCtx(ctx, fmt.Sprintf(":seedling: *New Org Provisioned:* `%s`", slackEscape(orgID)))
}

// NotifyProUpgrade sends a Slack message when an org upgrades to PRO.
// Accepts a parent context — see NotifyNewOrg.
func (f *FounderAlerts) NotifyProUpgrade(ctx context.Context, orgID string) {
	f.sendCtx(ctx, fmt.Sprintf(":tada: *PRO Upgrade!* Org `%s` just paid for MetricGuard PRO!", slackEscape(orgID)))
}

func (f *FounderAlerts) sendCtx(ctx context.Context, text string) {
	if f.webhookURL == "" {
		f.log.Debug("founder alert skipped: no webhook configured")
		return
	}

	payload, _ := json.Marshal(map[string]string{"text": text})

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, f.webhookURL, bytes.NewReader(payload))
	if err != nil {
		f.log.Error("founder alert build request", "error", err)
		return
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := f.client.Do(req)
	if err != nil {
		f.log.Error("founder alert failed", "error", err)
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		f.log.Error("founder alert non-200", "status", resp.StatusCode)
	}
}
