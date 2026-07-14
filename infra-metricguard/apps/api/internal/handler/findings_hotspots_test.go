package handler_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/metricguard/api/internal/handler"
	"github.com/metricguard/api/internal/middleware"
)

// Audit batch rank=25 — Hotspots PRO-gating.
//
// /api/v1/findings/hotspots is mounted under middleware.RequirePro in
// cmd/server/main.go. The gate reads the tier off the request context (set
// by middleware.ProGuard) and rejects callers that are not pro/enterprise.
// The current rejection is 402 (StatusPaymentRequired), not the 403 the
// spec mentioned — this test pins ACTUAL behavior so a refactor of the
// guard cannot silently downgrade the contract.

func TestFindings_HotspotsPROGate(t *testing.T) {
	// Plain handler that would otherwise serve the response — wrapping
	// it in RequirePro lets us focus on the gate, no DB needed.
	served := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("hotspots-payload"))
	})
	guarded := middleware.RequirePro(served)

	cases := []struct {
		tier     string
		wantCode int
	}{
		{"credits", http.StatusPaymentRequired},
		{"basic", http.StatusPaymentRequired},
		{"free", http.StatusPaymentRequired},
		{"", http.StatusPaymentRequired},
		{"pro", http.StatusOK},
		{"enterprise", http.StatusOK},
	}

	for _, c := range cases {
		t.Run("tier="+c.tier, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/api/v1/findings/hotspots", nil)
			if c.tier != "" {
				req = req.WithContext(context.WithValue(req.Context(), handler.TierKey(), c.tier))
			}
			rec := httptest.NewRecorder()
			guarded.ServeHTTP(rec, req)
			if rec.Code != c.wantCode {
				t.Fatalf("tier=%q: got %d want %d (body: %s)", c.tier, rec.Code, c.wantCode, rec.Body.String())
			}
			if c.wantCode == http.StatusPaymentRequired {
				if !strings.Contains(rec.Body.String(), "available with Enterprise") {
					t.Fatalf("tier=%q: route-accurate Enterprise message missing: %s", c.tier, rec.Body.String())
				}
				if strings.Contains(rec.Body.String(), "PRO users") {
					t.Fatalf("tier=%q: stale PRO wording returned: %s", c.tier, rec.Body.String())
				}
			}
		})
	}
}
