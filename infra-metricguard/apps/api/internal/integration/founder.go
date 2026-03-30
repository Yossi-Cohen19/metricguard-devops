package integration

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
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

// NotifyNewOrg sends a Slack message when a new organization is provisioned.
// Fire-and-forget — call from a goroutine.
func (f *FounderAlerts) NotifyNewOrg(orgID string) {
	f.send(fmt.Sprintf(":seedling: *New Org Provisioned:* `%s`", orgID))
}

// NotifyProUpgrade sends a Slack message when an org upgrades to PRO.
// Fire-and-forget — call from a goroutine.
func (f *FounderAlerts) NotifyProUpgrade(orgID string) {
	f.send(fmt.Sprintf(":tada: *PRO Upgrade!* Org `%s` just paid for MetricGuard PRO!", orgID))
}

func (f *FounderAlerts) send(text string) {
	if f.webhookURL == "" {
		f.log.Debug("founder alert skipped: no webhook configured")
		return
	}

	payload, _ := json.Marshal(map[string]string{"text": text})

	resp, err := f.client.Post(f.webhookURL, "application/json", bytes.NewReader(payload))
	if err != nil {
		f.log.Warn("founder alert failed", "error", err)
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		f.log.Warn("founder alert non-200", "status", resp.StatusCode)
	}
}
