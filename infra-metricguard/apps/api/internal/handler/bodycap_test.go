package handler

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// TestBodyCap asserts the authenticated JSON endpoints reject an over-cap
// request body with 400 before touching the database (G1). The oversized
// body trips http.MaxBytesReader during JSON decode, which happens before
// any DB access — so a nil db is never reached. (no DB required)
func TestBodyCap(t *testing.T) {
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	ctxWithOrg := func() context.Context {
		return context.WithValue(context.Background(), orgIDKey, "org_bodycap")
	}

	cases := []struct {
		name    string
		cap     int
		method  string
		handler func(w http.ResponseWriter, r *http.Request)
	}{
		{"coupons.Redeem", couponRedeemMaxBytes, http.MethodPost, NewCouponsHandler(nil, log).Redeem},
		{"credits.Complete", creditsBodyMaxBytes, http.MethodPost, NewCreditsHandler(nil, log).Complete},
		{"integrations.Toggle", integrationsToggleMaxBytes, http.MethodPut, NewIntegrationsHandler(nil, log, nil).Toggle},
		{"orgSettings.Patch", orgSettingsMaxBytes, http.MethodPatch, NewOrgSettingsHandler(nil, log).Patch},
		{"policy.Upload", policyUploadMaxBytes, http.MethodPost, NewPolicyHandler(nil, log).Upload},
		// Audit batch rank=21 — baseline upload trips MaxBytesReader at 1 MiB
		// before any DB access, mirroring the other authenticated JSON endpoints.
		{"baseline.Upload", baselineUploadMaxBytes, http.MethodPost, NewBaselineHandler(nil, log).Upload},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			// A valid-looking JSON object padded well past the cap. The
			// reader cuts off mid-stream, so the decode errors out.
			oversized := `{"x":"` + strings.Repeat("A", tc.cap+1024) + `"}`
			req := httptest.NewRequest(tc.method, "/", strings.NewReader(oversized))
			req = req.WithContext(ctxWithOrg())
			rec := httptest.NewRecorder()

			tc.handler(rec, req)

			if rec.Code != http.StatusBadRequest {
				t.Fatalf("over-cap body: got status %d, want 400 (body: %s)", rec.Code, rec.Body.String())
			}
		})
	}
}
