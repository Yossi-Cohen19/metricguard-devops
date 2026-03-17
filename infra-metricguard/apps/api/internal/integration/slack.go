package integration

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
)

// SlackClient sends alert notifications to a Slack channel via webhook.
type SlackClient struct {
	webhookURL string
	client     *http.Client
}

// NewSlackClient creates a new SlackClient.
func NewSlackClient(webhookURL string) *SlackClient {
	return &SlackClient{
		webhookURL: webhookURL,
		client:     &http.Client{},
	}
}

// Enabled returns true if the Slack integration is configured.
func (s *SlackClient) Enabled() bool {
	return s.webhookURL != ""
}

// SendCardinalityAlert sends a rich Slack alert for a critical finding.
func (s *SlackClient) SendCardinalityAlert(finding CriticalFinding) error {
	payload := map[string]any{
		"blocks": []any{
			map[string]any{
				"type": "header",
				"text": map[string]string{
					"type": "plain_text",
					"text": fmt.Sprintf("🚨 %s Cardinality Risk Detected", finding.Severity),
				},
			},
			map[string]any{
				"type": "section",
				"fields": []map[string]string{
					{"type": "mrkdwn", "text": fmt.Sprintf("*Rule:*\n`%s`", finding.RuleID)},
					{"type": "mrkdwn", "text": fmt.Sprintf("*Severity:*\n%s", finding.Severity)},
					{"type": "mrkdwn", "text": fmt.Sprintf("*Repository:*\n%s", finding.Repository)},
					{"type": "mrkdwn", "text": fmt.Sprintf("*File:*\n`%s`", finding.FilePath)},
				},
			},
			map[string]any{
				"type": "section",
				"text": map[string]string{
					"type": "mrkdwn",
					"text": finding.Message,
				},
			},
			map[string]any{
				"type": "divider",
			},
			map[string]any{
				"type": "context",
				"elements": []map[string]string{
					{"type": "mrkdwn", "text": "Sent by *MetricGuard v3* | FinOps & Observability Scanner"},
				},
			},
		},
	}

	body, err := json.Marshal(payload)
	if err != nil {
		return fmt.Errorf("marshal slack payload: %w", err)
	}

	resp, err := s.client.Post(s.webhookURL, "application/json", bytes.NewReader(body))
	if err != nil {
		return fmt.Errorf("slack webhook call: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("slack webhook error: status %d", resp.StatusCode)
	}

	return nil
}
