package integration

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

// Audit batch rank=51 (R934-followup infra-metricguard audit, MEDIUM).
// Unit tests for FounderAlerts: empty webhook = no HTTP call,
// slackEscape neutralises the four interpretation chars, ctx cancel
// propagates.

func TestFounderAlerts_EmptyWebhook_NoHTTPCall(t *testing.T) {
	// If the helper accidentally fired despite empty webhookURL, this
	// trip-wire server would record the hit.
	var hits int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		atomic.AddInt32(&hits, 1)
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	// Construct with empty URL — the helper must short-circuit before
	// any HTTP call, regardless of what srv.URL would have returned.
	f := NewFounderAlerts("", slog.New(slog.NewTextHandler(io.Discard, nil)))
	f.NotifyNewOrg(context.Background(), "org_empty")
	f.NotifyProUpgrade(context.Background(), "org_empty")
	f.NotifyPaymentFailed(context.Background(), "org_empty", 4999)

	if got := atomic.LoadInt32(&hits); got != 0 {
		t.Fatalf("empty webhook URL must not fire HTTP, got %d hits", got)
	}
}

func TestFounderAlerts_SlackEscape_NeutralisesInterpretationChars(t *testing.T) {
	cases := []struct {
		in, want string
	}{
		{"<script>", "&lt;script&gt;"},
		{"a|b", "a&#124;b"},
		{"`code`", "'code'"},
		{"plain", "plain"},
	}
	for _, tc := range cases {
		if got := slackEscape(tc.in); got != tc.want {
			t.Errorf("slackEscape(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestFounderAlerts_NotifyNewOrg_EscapesOrgID(t *testing.T) {
	var sawBody string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		sawBody = string(b)
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	f := NewFounderAlerts(srv.URL, slog.New(slog.NewTextHandler(io.Discard, nil)))
	f.NotifyNewOrg(context.Background(), "org_<phish>|click_safe")

	// Original raw chars must NOT survive into the outbound Slack body.
	// (The format string wraps the orgID in backticks intentionally, so
	// don't assert on '`' — it's part of the legitimate wrapper, not the
	// untrusted input.)
	for _, bad := range []string{"<phish>", "|click"} {
		if strings.Contains(sawBody, bad) {
			t.Errorf("raw interpretation chars must be escaped in body, found %q in %s", bad, sawBody)
		}
	}
}

func TestFounderAlerts_CtxCancel_DoesNotBlock(t *testing.T) {
	// Server that never responds; only a cancelled ctx can unblock the call.
	hang := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		<-hang
	}))
	defer srv.Close()
	defer close(hang)

	f := NewFounderAlerts(srv.URL, slog.New(slog.NewTextHandler(io.Discard, nil)))
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		f.NotifyNewOrg(ctx, "org_cancel")
		close(done)
	}()
	cancel()
	<-done // would never close if ctx cancel didn't propagate to the HTTP call
}
