package integration

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

// Audit batch rank=51 (R934-followup infra-metricguard audit, MEDIUM).
// Unit tests for Notifier fanout: NotifyCritical hits both Jira + Slack
// when both are enabled, NotifyScanSummary gates Jira on CriticalCount>0,
// disabled clients are skipped.

func newCountingServer(t *testing.T) (string, *int32) {
	t.Helper()
	var hits int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		atomic.AddInt32(&hits, 1)
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"key":"MG-NTX-1"}`))
	}))
	t.Cleanup(srv.Close)
	return srv.URL, &hits
}

func quietLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func TestNotifier_NotifyCritical_HitsBothWhenEnabled(t *testing.T) {
	jURL, jHits := newCountingServer(t)
	sURL, sHits := newCountingServer(t)

	jira := NewJiraClient(jURL, "u", "t", "MG")
	slack := NewSlackClient(sURL)
	n := NewNotifier(jira, slack, quietLogger())

	n.NotifyCritical(sampleFinding())

	if got := atomic.LoadInt32(jHits); got != 1 {
		t.Errorf("Jira hit %d times, want 1", got)
	}
	if got := atomic.LoadInt32(sHits); got != 1 {
		t.Errorf("Slack hit %d times, want 1", got)
	}
}

func TestNotifier_NotifyCritical_SkipsDisabledClients(t *testing.T) {
	sURL, sHits := newCountingServer(t)

	// Empty Jira URL → Enabled()=false → no HTTP call.
	jira := NewJiraClient("", "", "", "MG")
	slack := NewSlackClient(sURL)
	n := NewNotifier(jira, slack, quietLogger())

	n.NotifyCritical(sampleFinding())

	if got := atomic.LoadInt32(sHits); got != 1 {
		t.Errorf("Slack still must fire, hit %d times", got)
	}
}

func TestNotifier_NotifyScanSummary_GatesJiraOnCritical(t *testing.T) {
	jURL, jHits := newCountingServer(t)
	sURL, sHits := newCountingServer(t)

	jira := NewJiraClient(jURL, "u", "t", "MG")
	slack := NewSlackClient(sURL)
	n := NewNotifier(jira, slack, quietLogger())

	// CriticalCount=0 → Slack fires (every scan summary), Jira skipped.
	n.NotifyScanSummary(ScanSummary{Repository: "metricguard/quiet", TotalFindings: 5, CriticalCount: 0})
	if got := atomic.LoadInt32(sHits); got != 1 {
		t.Errorf("Slack should fire on 0-critical summary; hit %d times", got)
	}
	if got := atomic.LoadInt32(jHits); got != 0 {
		t.Errorf("Jira must not fire on 0-critical summary; hit %d times", got)
	}

	// CriticalCount>0 → both fire.
	n.NotifyScanSummary(ScanSummary{Repository: "metricguard/loud", TotalFindings: 8, CriticalCount: 2})
	if got := atomic.LoadInt32(sHits); got != 2 {
		t.Errorf("Slack hit %d times after second summary, want 2", got)
	}
	if got := atomic.LoadInt32(jHits); got != 1 {
		t.Errorf("Jira hit %d times after critical summary, want 1", got)
	}
}

func TestNotifier_CreateJiraIssue_ReturnsEmptyWhenDisabled(t *testing.T) {
	jira := NewJiraClient("", "", "", "MG")
	slack := NewSlackClient("")
	n := NewNotifier(jira, slack, quietLogger())

	key, err := n.CreateJiraIssue(sampleFinding())
	if err != nil {
		t.Fatalf("CreateJiraIssue with disabled Jira must not error: %v", err)
	}
	if key != "" {
		t.Errorf("CreateJiraIssue with disabled Jira must return \"\", got %q", key)
	}
}
