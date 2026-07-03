package middleware

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"strings"
	"testing"
)

// TestMaskingHandler_MasksStripeObjectIDs covers G2-Issue-14: every
// Stripe object-ID prefix the webhook handler surfaces on a log line
// must be redacted by the MaskingHandler. Pre-S30 only cus_/sub_/sk_/
// whsec_ were covered; pi_/in_/ch_/cs_/seti_/evt_/price_/prod_/pm_/
// card_ landed in CloudWatch in clear text.
func TestMaskingHandler_MasksStripeObjectIDs(t *testing.T) {
	cases := []struct {
		name    string
		message string
		// The fragment we expect to NOT appear in the masked output.
		// A prefix-only mask still includes the first 8 chars (matching
		// the existing SafePrefix shape), so we check on the random
		// suffix portion only.
		mustNotContain string
	}{
		{
			name:           "payment_intent",
			message:        "stripe error pi_3PaymentIntentSuffixXYZ123 failed",
			mustNotContain: "PaymentIntentSuffixXYZ123",
		},
		{
			name:           "invoice",
			message:        "invoice in_1InvoiceSuffixABC456 amount_due=900",
			mustNotContain: "InvoiceSuffixABC456",
		},
		{
			name:           "charge",
			message:        "charge ch_1ChargeSuffixDEF789 succeeded",
			mustNotContain: "ChargeSuffixDEF789",
		},
		{
			name:           "checkout_session",
			message:        "session cs_test_CheckoutSuffixGHI012 completed",
			mustNotContain: "CheckoutSuffixGHI012",
		},
		{
			name:           "setup_intent",
			message:        "setup seti_1SetupIntentSuffixJKL345",
			mustNotContain: "SetupIntentSuffixJKL345",
		},
		{
			name:           "event",
			message:        "event evt_1EventSuffixMNO678 processed",
			mustNotContain: "EventSuffixMNO678",
		},
		{
			name:           "price",
			message:        "price price_1PriceSuffixPQR901 selected",
			mustNotContain: "PriceSuffixPQR901",
		},
		{
			name:           "product",
			message:        "product prod_ProductSuffixSTU234 created",
			mustNotContain: "ProductSuffixSTU234",
		},
		{
			name:           "payment_method",
			message:        "pm pm_1PaymentMethodSuffixVWX567 attached",
			mustNotContain: "PaymentMethodSuffixVWX567",
		},
		{
			name:           "card",
			message:        "card card_1CardSuffixYZA890",
			mustNotContain: "CardSuffixYZA890",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var buf bytes.Buffer
			inner := slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug})
			logger := slog.New(NewMaskingHandler(inner))
			logger.Info(tc.message)
			out := buf.String()
			if strings.Contains(out, tc.mustNotContain) {
				t.Errorf("expected %q to NOT appear in masked log output; got: %s", tc.mustNotContain, out)
			}
			// Sanity: the line did get logged (so the test isn't a no-op).
			if !strings.Contains(out, "***") {
				t.Errorf("expected masking sentinel \"***\" in output, got: %s", out)
			}
		})
	}
}

// TestMaskingHandler_MasksWhsecWithBase64Specials covers R2 P1-C / E2:
// realistic Svix/Clerk signing secrets are base64 and contain `/`, `+`,
// `=`. The prior `whsec_[a-zA-Z0-9]+` charset stopped the match at the
// first such char, so the tail of the secret (everything after the first
// `/` or `+`) survived in cleartext. The widened `whsec_[a-zA-Z0-9/+=]+`
// charset must consume the whole secret.
func TestMaskingHandler_MasksWhsecWithBase64Specials(t *testing.T) {
	// Tail fragment that lives AFTER the first `/` — it must not survive.
	tail := "TailAfterSlash+Plus=Equals"
	secret := "whsec_MfKQ9r8a/" + tail
	var buf bytes.Buffer
	inner := slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug})
	logger := slog.New(NewMaskingHandler(inner))
	logger.Info("svix signing secret: " + secret)
	out := buf.String()
	if strings.Contains(out, tail) {
		t.Errorf("whsec base64 tail leaked past the first '/': %s", out)
	}
	if !strings.Contains(out, "***") {
		t.Errorf("expected masking sentinel \"***\" in output, got: %s", out)
	}
}

func TestMaskingHandler_MasksLcflCloudProviderEnvVars(t *testing.T) {
	cases := []struct {
		name           string
		message        string
		mustNotContain string
	}{
		{
			name:           "aws_secret_access_key",
			message:        "AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
			mustNotContain: "FEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
		},
		{
			name:           "aws_session_token",
			message:        "AWS_SESSION_TOKEN=IQoJb3JpZ2luX2VjELongSecretSessionToken",
			mustNotContain: "Z2luX2VjELongSecretSessionToken",
		},
		{
			name:           "gcp_sa_json",
			message:        `MG_GCP_SA_JSON={"private_key":"-----BEGIN PRIVATE KEY-----abc123"}`,
			mustNotContain: "PRIVATE KEY-----abc123",
		},
		{
			name:           "azure_client_secret",
			message:        "AZURE_CLIENT_SECRET=az-secret-value-abcdefgh",
			mustNotContain: "secret-value-abcdefgh",
		},
		{
			name:           "prometheus_token",
			message:        "MG_PROM_TOKEN=prometheus-bearer-token-abcdefgh",
			mustNotContain: "prometheus-bearer-token-abcdefgh",
		},
		{
			name:           "datadog_api_key",
			message:        "MG_DD_API_KEY=datadog-api-key-abcdefgh",
			mustNotContain: "datadog-api-key-abcdefgh",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var buf bytes.Buffer
			inner := slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug})
			logger := slog.New(NewMaskingHandler(inner))
			logger.Info(tc.message)
			out := buf.String()
			if strings.Contains(out, tc.mustNotContain) {
				t.Errorf("LCFL cloud env value leaked in masked output: %s", out)
			}
			if !strings.Contains(out, "***") {
				t.Errorf("expected masking sentinel \"***\" in output, got: %s", out)
			}
		})
	}
}

// TestMaskingHandler_MasksAdminAPISecret covers the P5-ADMIN-001 admin
// shared secret in both its env-var (ADMIN_API_SECRET=…) and on-the-wire
// header (X-Admin-Secret: …) forms. The non-secret X-Admin-User-ID stays
// readable (it is recorded as a SafePrefix in the audit trail by design).
func TestMaskingHandler_MasksAdminAPISecret(t *testing.T) {
	cases := []struct {
		name           string
		message        string
		mustNotContain string
	}{
		{
			name:           "env_var_form",
			message:        "ADMIN_API_SECRET=s3cret-admin-value-abcdefgh",
			mustNotContain: "s3cret-admin-value-abcdefgh",
		},
		{
			name:           "header_form",
			message:        "forwarded headers: X-Admin-Secret: s3cret-admin-value-abcdefgh",
			mustNotContain: "s3cret-admin-value-abcdefgh",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var buf bytes.Buffer
			inner := slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug})
			logger := slog.New(NewMaskingHandler(inner))
			logger.Info(tc.message)
			out := buf.String()
			if strings.Contains(out, tc.mustNotContain) {
				t.Errorf("admin secret leaked in masked output: %s", out)
			}
			if !strings.Contains(out, "***") {
				t.Errorf("expected masking sentinel \"***\" in output, got: %s", out)
			}
		})
	}
}

func TestMaskingHandler_MasksUploadReceipt(t *testing.T) {
	receipt := "mgr_" + strings.Repeat("a", 64)
	var buf bytes.Buffer
	inner := slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug})
	logger := slog.New(NewMaskingHandler(inner))
	logger.Info("receipt retry", "receipt", receipt, "header", "X-MG-Scan-Receipt: "+receipt)
	out := buf.String()
	if strings.Contains(out, receipt) {
		t.Errorf("upload receipt leaked in masked output: %s", out)
	}
	if !strings.Contains(out, "***") {
		t.Errorf("expected masking sentinel \"***\" in output, got: %s", out)
	}
}

// TestMaskingHandler_PreservesAdminUserIDHeader pins that the non-secret
// X-Admin-User-ID header is NOT masked — the audit trail intentionally
// records its SafePrefix, and over-masking it would blind incident triage.
func TestMaskingHandler_PreservesAdminUserIDHeader(t *testing.T) {
	var buf bytes.Buffer
	inner := slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug})
	logger := slog.New(NewMaskingHandler(inner))
	logger.Info("admin attempt", "actor", "X-Admin-User-ID=user_2abcDEF")
	out := buf.String()
	if !strings.Contains(out, "user_2abcDEF") {
		t.Errorf("X-Admin-User-ID (non-secret) must not be masked; got: %s", out)
	}
}

// TestMaskingHandler_PreservesNonSensitiveText guards against regex
// over-broadening — the prefix patterns must not eat innocuous tokens
// that happen to start with the same letters.
func TestMaskingHandler_PreservesNonSensitiveText(t *testing.T) {
	cases := []string{
		"checkout completed successfully",
		"income statement processed",
		"price chart updated",
		"product launched",
		"insulin pump status",
		"chairs rearranged",
	}
	for _, msg := range cases {
		var buf bytes.Buffer
		inner := slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug})
		logger := slog.New(NewMaskingHandler(inner))
		logger.Info(msg)

		var decoded map[string]any
		if err := json.NewDecoder(&buf).Decode(&decoded); err != nil {
			t.Fatalf("decode log line: %v", err)
		}
		got, _ := decoded["msg"].(string)
		if got != msg {
			// Regex requires an underscore boundary (e.g. `pi_`, `ch_`)
			// so plain English words must round-trip unchanged.
			t.Errorf("non-sensitive message mutated by masker: want %q got %q", msg, got)
		}
	}
	_ = context.Background()
}
