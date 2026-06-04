package handler

import (
	"strings"
	"testing"
)

// Codex round-4 R4-6: handler-side maskScanErrorMessage must cover the
// Wave-2.5 live-provider secrets that round-3 R3-6 added to logmask.go.
// Upstream-SDK error strings (vendor SDKs that echo env-var settings,
// header dumps, etc.) get INSERTed into scan_errors.error_message
// before slog.MaskingHandler ever sees them, so this scan-time mask is
// the only defense for the Wave-2.5 surface at the DB-write layer.
func TestMaskScanErrorMessage_Wave25Wire(t *testing.T) {
	cases := []struct {
		name   string
		in     string
		mustNotContain string
		mustContain    string
	}{
		{
			name:           "Authorization Bearer header dump",
			in:             "request failed: Authorization: Bearer abcdef1234567890leakedtoken",
			mustNotContain: "abcdef1234567890leakedtoken",
			mustContain:    "***",
		},
		{
			name:           "X-Scope-OrgID multi-tenant header",
			in:             "outbound: X-Scope-OrgID: customer-acme-prod",
			mustNotContain: "customer-acme-prod",
			mustContain:    "***",
		},
		{
			name:           "SIGNOZ-API-KEY header form",
			in:             "headers: SIGNOZ-API-KEY: signoz-secret-key-xyz12345",
			mustNotContain: "signoz-secret-key-xyz12345",
			mustContain:    "***",
		},
		{
			name:           "MG_MIMIR_TOKEN env-var echo",
			in:             "env: MG_MIMIR_TOKEN=mimir-bearer-token-abc12345",
			mustNotContain: "mimir-bearer-token-abc12345",
			mustContain:    "***",
		},
		{
			name:           "MG_MIMIR_TENANT_ID env-var echo (PII)",
			in:             "config: MG_MIMIR_TENANT_ID=customer-tenant-prod",
			mustNotContain: "customer-tenant-prod",
			mustContain:    "***",
		},
		{
			name:           "MG_TEMPO_TOKEN env-var echo",
			in:             "MG_TEMPO_TOKEN=tempo-bearer-secret-token-987654321",
			mustNotContain: "tempo-bearer-secret-token-987654321",
			mustContain:    "***",
		},
		{
			name:           "MG_TEMPO_BASIC_AUTH env-var echo",
			in:             "MG_TEMPO_BASIC_AUTH=alice:super-secret-pw",
			mustNotContain: "super-secret-pw",
			mustContain:    "***",
		},
		{
			name:           "MG_SIGNOZ_API_KEY env-var echo",
			in:             "MG_SIGNOZ_API_KEY=signoz-key-secret-abcdefgh",
			mustNotContain: "signoz-key-secret-abcdefgh",
			mustContain:    "***",
		},
		{
			name:           "MG_DD_API_KEY env-var echo (Wave-2 back-fill)",
			in:             "MG_DD_API_KEY=0123456789abcdef0123456789abcdef",
			mustNotContain: "0123456789abcdef0123456789abcdef",
			mustContain:    "***",
		},
		{
			name:           "MG_PROM_TOKEN env-var echo (Wave-2 back-fill)",
			in:             "MG_PROM_TOKEN=prom-bearer-secret-token-zzz",
			mustNotContain: "prom-bearer-secret-token-zzz",
			mustContain:    "***",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := maskScanErrorMessage(tc.in)
			if strings.Contains(got, tc.mustNotContain) {
				t.Errorf("mask leaked %q in output: %q", tc.mustNotContain, got)
			}
			if !strings.Contains(got, tc.mustContain) {
				t.Errorf("mask did not redact (no %q in output): %q", tc.mustContain, got)
			}
		})
	}
}

// Codex round-4 R4-6: scan_errors whsec_ regex must match the base64
// charset (`/+=`) that the middleware logmask.go uses, so a Stripe/
// Svix webhook secret echo gets fully redacted at INSERT time.
func TestMaskScanErrorMessage_WhsecBase64Parity(t *testing.T) {
	// Realistic Stripe webhook secret format (base64 with /+=).
	leaked := "whsec_AbCd1234EfGh5678/+IjKlMnOpQrSt=="
	out := maskScanErrorMessage("upstream: " + leaked + " bad signature")
	if strings.Contains(out, leaked) {
		t.Fatalf("whsec_ base64 leaked through mask: %q", out)
	}
	if !strings.Contains(out, "***") {
		t.Fatalf("whsec_ not masked: %q", out)
	}
}
