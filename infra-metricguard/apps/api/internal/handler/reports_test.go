package handler

import (
	"testing"

	"github.com/metricguard/api/internal/model"
)

func TestSafeRepositoryDisplay(t *testing.T) {
	tests := []struct {
		name string
		raw  string
		want string
	}{
		{"https", "https://github.com/acme/widgets.git", "acme/widgets"},
		{"credential_url", "https://private-token@github.com/acme/widgets.git?token=hidden", "acme/widgets"},
		{"ssh", "git@github.com:acme/widgets.git", "acme/widgets"},
		{"plain", "acme/widgets", "acme/widgets"},
		{"redacted", "redacted", ""},
		{"unsafe", "acme/widgets?token=hidden", ""},
		{"control", "acme/widget\nsecret", ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := safeRepositoryDisplay(tt.raw); got != tt.want {
				t.Fatalf("safeRepositoryDisplay(%q) = %q, want %q", tt.raw, got, tt.want)
			}
		})
	}
}

func TestSafeRevisionDisplay(t *testing.T) {
	if got := safeCommitDisplay("ABCDEF1234567"); got != "abcdef1234567" {
		t.Fatalf("safe commit = %q", got)
	}
	if got := safeCommitDisplay("not-a-commit-secret"); got != "" {
		t.Fatalf("unsafe commit leaked: %q", got)
	}
	if got := safeBranchDisplay("feature/customer-receipts"); got != "feature/customer-receipts" {
		t.Fatalf("safe branch = %q", got)
	}
	for _, unsafe := range []string{"feature/../secret", "main?token=secret", "line\nbreak"} {
		if got := safeBranchDisplay(unsafe); got != "" {
			t.Fatalf("unsafe branch %q leaked as %q", unsafe, got)
		}
	}
}

func TestConsistentReportParseState(t *testing.T) {
	tests := []struct {
		state model.ReportParseState
		count int
		want  model.ReportParseState
	}{
		{model.ReportParseStateClean, 0, model.ReportParseStateClean},
		{model.ReportParseStateFindings, 2, model.ReportParseStateFindings},
		{model.ReportParseStateNeedsAttention, 0, model.ReportParseStateNeedsAttention},
		{model.ReportParseStateClean, 1, model.ReportParseStateNeedsAttention},
		{model.ReportParseStateFindings, 0, model.ReportParseStateNeedsAttention},
		{model.ReportParseState("unexpected"), 0, model.ReportParseStateNeedsAttention},
	}
	for _, tt := range tests {
		if got := consistentReportParseState(tt.state, tt.count); got != tt.want {
			t.Errorf("state=%q count=%d: got %q, want %q", tt.state, tt.count, got, tt.want)
		}
	}
}
