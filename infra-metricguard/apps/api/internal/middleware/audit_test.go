package middleware

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/metricguard/api/internal/handler"
)

func newJSONLogger(buf *bytes.Buffer) *slog.Logger {
	return slog.New(slog.NewJSONHandler(buf, &slog.HandlerOptions{Level: slog.LevelDebug}))
}

// Audit batch rank=24 — AuditLog middleware regression pins.
//
// Five concerns:
//   1. Every entry in auditedPaths emits exactly one structured "audit"
//      record with the right action; method/path/status/duration are set.
//   2. The three prefix entries (POST /api/v1/findings/,
//      PUT /api/v1/integrations/, GET /api/v1/admin/) match a real
//      sub-route, not just the exact prefix string.
//   3. Non-audited routes (GET /api/v1/findings, /healthz) emit nothing.
//   4. X-License-Key is masked through SafePrefix in actor.license_key_prefix;
//      the raw secret never reaches the log buffer.
//   5. Org context propagates from the request context into actor.org_id.
//   6. matchAuditPath unit covers each prefix pattern + a non-match.

func okHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"ok":true}`))
	})
}

type auditRecord struct {
	Level string `json:"level"`
	Msg   string `json:"msg"`
	Event struct {
		Action   string `json:"action"`
		Method   string `json:"method"`
		Path     string `json:"path"`
		Status   int    `json:"status"`
		Duration int64  `json:"duration"` // slog.JSONHandler emits time.Duration as nanoseconds.
	} `json:"event"`
	Actor struct {
		IP               string `json:"ip"`
		UserAgent        string `json:"user_agent"`
		OrgID            string `json:"org_id"`
		LicenseKeyPrefix string `json:"license_key_prefix"`
	} `json:"actor"`
	Request struct {
		RequestID     string `json:"request_id"`
		ResponseBytes int64  `json:"response_bytes"`
	} `json:"request"`
}

func parseAudit(t *testing.T, buf *bytes.Buffer) auditRecord {
	t.Helper()
	line := strings.TrimSpace(buf.String())
	if line == "" {
		t.Fatalf("expected one audit record, got empty buffer")
	}
	if strings.Contains(line, "\n") {
		t.Fatalf("expected exactly one audit record, got multiple lines:\n%s", line)
	}
	var rec auditRecord
	if err := json.Unmarshal([]byte(line), &rec); err != nil {
		t.Fatalf("decode audit record: %v (raw: %s)", err, line)
	}
	return rec
}

func TestAuditLog_EveryAuditedPathEmitsRecord(t *testing.T) {
	// Build a single (method, path, want_action) row per auditedPaths entry.
	// Prefix entries (paths ending in "/") get an explicit sub-route that a
	// real handler would see.
	rows := []struct {
		method, path, want string
	}{
		{http.MethodPost, "/api/v1/license/validate", "license.validate"},
		{http.MethodPost, "/api/v1/license/regenerate", "license.regenerate"},
		{http.MethodPost, "/api/v1/sarif/upload", "sarif.upload"},
		{http.MethodPost, "/api/v1/billing/checkout", "billing.checkout"},
		{http.MethodPost, "/api/v1/billing/portal", "billing.portal"},
		{http.MethodPost, "/api/v1/billing/credits/checkout", "billing.credits_checkout"},
		{http.MethodPost, "/api/v1/webhooks/stripe", "billing.webhook"},
		{http.MethodPost, "/api/v1/orgs/provision", "org.provision"},
		{http.MethodPost, "/api/v1/orgs/self-provision", "org.self_provision"},
		{http.MethodPost, "/api/v1/credits/reserve", "credits.reserve"},
		{http.MethodPost, "/api/v1/credits/complete", "credits.complete"},
		{http.MethodPost, "/api/v1/credits/release", "credits.release"},
		{http.MethodPost, "/api/v1/coupons/redeem", "coupons.redeem"},
		{http.MethodPost, "/api/v1/baselines", "baselines.upload"},
		{http.MethodPost, "/api/v1/policies/results", "policies.upload"},
		{http.MethodDelete, "/api/v1/policies/results", "policies.clear_history"},
		{http.MethodPatch, "/api/v1/findings/bulk", "findings.bulk_update"},
		{http.MethodPatch, "/api/v1/org/settings", "org.settings_update"},
		// Prefix entries — exercise a representative sub-route.
		{http.MethodPost, "/api/v1/findings/abc-123/jira", "findings.jira"},
		{http.MethodPut, "/api/v1/integrations/slack", "integrations.toggle"},
		{http.MethodGet, "/api/v1/admin/metrics", "admin.read"},
		{http.MethodPost, "/api/v1/admin/orgs/org_x/set-active", "admin.write"},
	}

	if len(rows) != len(auditedPaths) {
		t.Fatalf("row count drift: %d test rows vs %d auditedPaths entries — keep them in lock-step",
			len(rows), len(auditedPaths))
	}

	for _, r := range rows {
		t.Run(r.method+" "+r.path, func(t *testing.T) {
			var buf bytes.Buffer
			h := AuditLog(newJSONLogger(&buf))(okHandler())
			req := httptest.NewRequest(r.method, r.path, nil)
			h.ServeHTTP(httptest.NewRecorder(), req)

			rec := parseAudit(t, &buf)
			if rec.Event.Action != r.want {
				t.Fatalf("action: got %q want %q", rec.Event.Action, r.want)
			}
			if rec.Event.Method != r.method {
				t.Fatalf("method: got %q want %q", rec.Event.Method, r.method)
			}
			if rec.Event.Path != r.path {
				t.Fatalf("path: got %q want %q", rec.Event.Path, r.path)
			}
			if rec.Event.Status != http.StatusOK {
				t.Fatalf("status: got %d want 200", rec.Event.Status)
			}
			if rec.Event.Duration < 0 {
				t.Fatalf("duration negative (%d ns) in: %s", rec.Event.Duration, buf.String())
			}
		})
	}
}

func TestAuditLog_NonAuditedRoutesEmitNothing(t *testing.T) {
	cases := []struct{ method, path string }{
		{http.MethodGet, "/api/v1/findings"},
		{http.MethodGet, "/healthz"},
	}
	for _, c := range cases {
		t.Run(c.method+" "+c.path, func(t *testing.T) {
			var buf bytes.Buffer
			h := AuditLog(newJSONLogger(&buf))(okHandler())
			h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(c.method, c.path, nil))
			if got := buf.Len(); got != 0 {
				t.Fatalf("non-audited route leaked %d bytes: %s", got, buf.String())
			}
		})
	}
}

func TestAuditLog_LicenseKeyMaskedThroughSafePrefix(t *testing.T) {
	const fullKey = "mg_pro_secret_xyz123_dont_leak"
	var buf bytes.Buffer
	h := AuditLog(newJSONLogger(&buf))(okHandler())
	req := httptest.NewRequest(http.MethodPost, "/api/v1/sarif/upload", nil)
	req.Header.Set("X-License-Key", fullKey)
	h.ServeHTTP(httptest.NewRecorder(), req)

	if strings.Contains(buf.String(), fullKey) {
		t.Fatalf("raw license key leaked into audit log:\n%s", buf.String())
	}
	rec := parseAudit(t, &buf)
	wantPrefix := SafePrefix(fullKey)
	if rec.Actor.LicenseKeyPrefix != wantPrefix {
		t.Fatalf("actor.license_key_prefix: got %q want %q", rec.Actor.LicenseKeyPrefix, wantPrefix)
	}
}

func TestAuditLog_OrgIDPropagatesFromContext(t *testing.T) {
	var buf bytes.Buffer
	h := AuditLog(newJSONLogger(&buf))(okHandler())
	req := httptest.NewRequest(http.MethodPost, "/api/v1/sarif/upload", nil)
	req = req.WithContext(context.WithValue(req.Context(), handler.OrgIDKey(), "org_abc"))
	h.ServeHTTP(httptest.NewRecorder(), req)

	rec := parseAudit(t, &buf)
	if rec.Actor.OrgID != "org_abc" {
		t.Fatalf("actor.org_id: got %q want %q", rec.Actor.OrgID, "org_abc")
	}
}

func TestAuditLog_MatchAuditPath(t *testing.T) {
	cases := []struct {
		route string
		want  string
		ok    bool
	}{
		// Three prefix entries.
		{"POST /api/v1/findings/abc/jira", "findings.jira", true},
		{"PUT /api/v1/integrations/slack", "integrations.toggle", true},
		{"GET /api/v1/admin/metrics", "admin.read", true},
		// Exact match.
		{"POST /api/v1/license/validate", "license.validate", true},
		{"PATCH /api/v1/org/settings", "org.settings_update", true},
		// Non-match cases — wrong method, sibling path.
		{"GET /api/v1/findings", "", false},
		{"DELETE /api/v1/admin/metrics", "", false},
		{"POST /api/v1/healthz", "", false},
	}
	for _, c := range cases {
		t.Run(c.route, func(t *testing.T) {
			got, ok := matchAuditPath(c.route)
			if ok != c.ok || got != c.want {
				t.Fatalf("matchAuditPath(%q) = (%q, %v), want (%q, %v)",
					c.route, got, ok, c.want, c.ok)
			}
		})
	}
}
