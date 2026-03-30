package integration

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"time"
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
		client:     &http.Client{Timeout: 10 * time.Second},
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

// ScanSummary holds aggregated scan data for summary notifications.
type ScanSummary struct {
	Repository    string
	TotalFindings int
	CriticalCount int
	TotalCostUSD  float64
	DashboardURL  string
}

// SendScanSummary sends a rich Slack summary after a SARIF upload.
func (s *SlackClient) SendScanSummary(summary ScanSummary) error {
	costStr := fmt.Sprintf("$%.2f/mo", summary.TotalCostUSD)
	emoji := "📊"
	if summary.CriticalCount > 0 {
		emoji = "🚨"
	}

	payload := map[string]any{
		"blocks": []any{
			map[string]any{
				"type": "header",
				"text": map[string]string{
					"type": "plain_text",
					"text": fmt.Sprintf("%s MetricGuard Scan Complete", emoji),
				},
			},
			map[string]any{
				"type": "section",
				"fields": []map[string]string{
					{"type": "mrkdwn", "text": fmt.Sprintf("*Repository:*\n%s", summary.Repository)},
					{"type": "mrkdwn", "text": fmt.Sprintf("*Total Findings:*\n%d", summary.TotalFindings)},
					{"type": "mrkdwn", "text": fmt.Sprintf("*Critical:*\n%d", summary.CriticalCount)},
					{"type": "mrkdwn", "text": fmt.Sprintf("*Economic Impact:*\n%s", costStr)},
				},
			},
			map[string]any{
				"type": "actions",
				"elements": []any{
					map[string]any{
						"type": "button",
						"text": map[string]string{
							"type": "plain_text",
							"text": "View Dashboard",
						},
						"url": summary.DashboardURL,
					},
				},
			},
			map[string]any{
				"type": "divider",
			},
			map[string]any{
				"type": "context",
				"elements": []map[string]string{
					{"type": "mrkdwn", "text": "Sent by *MetricGuard* | FinOps & Observability Scanner"},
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
