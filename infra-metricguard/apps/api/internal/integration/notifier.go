package integration

import (
	"fmt"
	"log/slog"
)

// Notifier dispatches alerts to configured integrations (Jira, Slack).
type Notifier struct {
	jira  *JiraClient
	slack *SlackClient
	log   *slog.Logger
}

// NewNotifier creates a Notifier with the configured integrations.
func NewNotifier(jira *JiraClient, slack *SlackClient, log *slog.Logger) *Notifier {
	return &Notifier{jira: jira, slack: slack, log: log}
}

// NotifyScanSummary dispatches a scan summary alert to enabled integrations.
// Called asynchronously after a successful SARIF upload.
func (n *Notifier) NotifyScanSummary(summary ScanSummary) {
	if n.slack.Enabled() {
		if err := n.slack.SendScanSummary(summary); err != nil {
			n.log.Error("failed to send Slack scan summary", "error", err, "repo", summary.Repository)
		} else {
			n.log.Info("Slack scan summary sent", "repo", summary.Repository)
		}
	}

	// Jira: create a summary issue only for scans with critical findings
	if n.jira.Enabled() && summary.CriticalCount > 0 {
		finding := CriticalFinding{
			RuleID:     "SCAN-SUMMARY",
			Severity:   "critical",
			Repository: summary.Repository,
			FilePath:   "",
			Message: fmt.Sprintf(
				"MetricGuard scan found %d findings (%d critical). Estimated monthly impact: $%.2f. Dashboard: %s",
				summary.TotalFindings, summary.CriticalCount, summary.TotalCostUSD, summary.DashboardURL,
			),
		}
		issueKey, err := n.jira.CreateIssue(finding)
		if err != nil {
			n.log.Error("failed to create Jira scan summary issue", "error", err, "repo", summary.Repository)
		} else {
			n.log.Info("Jira scan summary issue created", "key", issueKey, "repo", summary.Repository)
		}
	}
}

// NotifyCritical dispatches alerts for critical severity findings.
// Called by the SARIF ingestion handler when critical findings are detected.
func (n *Notifier) NotifyCritical(finding CriticalFinding) {
	if n.jira.Enabled() {
		issueKey, err := n.jira.CreateIssue(finding)
		if err != nil {
			n.log.Error("failed to create Jira issue", "error", err, "rule", finding.RuleID)
		} else {
			n.log.Info("Jira issue created", "key", issueKey, "rule", finding.RuleID)
		}
	}

	if n.slack.Enabled() {
		if err := n.slack.SendCardinalityAlert(finding); err != nil {
			n.log.Error("failed to send Slack alert", "error", err, "rule", finding.RuleID)
		} else {
			n.log.Info("Slack alert sent", "rule", finding.RuleID)
		}
	}
}
