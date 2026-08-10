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
				"MetricGuard scan found %d findings (%d critical). Estimated monthly impact: %s. Dashboard: %s",
				summary.TotalFindings, summary.CriticalCount, summary.CostImpactText(), summary.DashboardURL,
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

// NotifyCriticalSlackOnly fires only the Slack channel alert. The SARIF
// handler uses this when it wants to drive Jira creation itself (so it can
// dedupe by fingerprint and persist the returned issue key).
func (n *Notifier) NotifyCriticalSlackOnly(finding CriticalFinding) {
	if !n.slack.Enabled() {
		return
	}
	if err := n.slack.SendCardinalityAlert(finding); err != nil {
		n.log.Error("failed to send Slack alert", "error", err, "rule", finding.RuleID)
	}
}

// CreateJiraIssue is the Jira-only counterpart of NotifyCriticalSlackOnly. It
// returns the created issue key so callers (e.g. the SARIF handler) can
// persist it for fingerprint-based dedup. Returns "" with a nil error when
// Jira is not configured.
func (n *Notifier) CreateJiraIssue(finding CriticalFinding) (string, error) {
	if !n.jira.Enabled() {
		return "", nil
	}
	return n.jira.CreateIssue(finding)
}
