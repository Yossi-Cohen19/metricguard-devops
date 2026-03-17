package integration

import (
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
