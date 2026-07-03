package middleware

import (
	"context"
	"log/slog"
	"regexp"
	"strings"
)

// Patterns that match sensitive values in log attributes.
//
// The license-key pattern uses an open-ended tier-token gate (`mg_<2-10
// lowercase chars>_<random>`) to match every prefix the API actually
// generates today (`mg_ent_`, `mg_basic_`, `mg_credits_`, `mg_trial_`)
// plus the legacy rows still in the database (`mg_pro_`, `mg_free_`).
// The case-insensitive flag covers operator typos where shell auto-cap
// turns a key into uppercase. Mirrors metricguard/core/log_masking.py.
var sensitivePatterns = []*regexp.Regexp{
	regexp.MustCompile(`(?i)mg_[a-z][a-z0-9]{1,9}_[a-zA-Z0-9]{12,}`), // license keys
	regexp.MustCompile(`cus_[a-zA-Z0-9]+`),                           // Stripe customer IDs
	regexp.MustCompile(`sk_(live|test)_[a-zA-Z0-9]+`),                // Stripe secret keys
	regexp.MustCompile(`whsec_[a-zA-Z0-9/+=]+`),                      // Svix/Stripe webhook secrets (base64 incl. /+=)
	regexp.MustCompile(`sub_[a-zA-Z0-9]+`),                           // Stripe subscription IDs
	// G2-Issue-14: Stripe object IDs that linkage-key into a customer's
	// payment graph. Not PCI-DSS-blocking on their own (Stripe IDs
	// aren't card data), but a SOC2-shaped leak when a log aggregator
	// holds them in cleartext. \w+ spans test/live infixes that Stripe
	// puts inside IDs (cs_test_xyz, sub_live_abc) — RE2 treats \w as
	// [A-Za-z0-9_]. Mirror update lives in
	// handler/sarif.go::scanErrorMaskPatterns — Sprint 41 (F2) owns
	// the eventual shared-package consolidation.
	regexp.MustCompile(`pi_\w+`),    // Stripe payment intents
	regexp.MustCompile(`in_\w+`),    // Stripe invoices
	regexp.MustCompile(`ch_\w+`),    // Stripe charges
	regexp.MustCompile(`cs_\w+`),    // Stripe checkout sessions
	regexp.MustCompile(`seti_\w+`),  // Stripe setup intents
	regexp.MustCompile(`evt_\w+`),   // Stripe events
	regexp.MustCompile(`price_\w+`), // Stripe price IDs
	regexp.MustCompile(`prod_\w+`),  // Stripe product IDs
	regexp.MustCompile(`pm_\w+`),    // Stripe payment methods
	regexp.MustCompile(`card_\w+`),  // Stripe card tokens
	// Codex round-3 R3-6: Wave-2.5 live-provider credentials. The
	// Python-side metricguard/core/log_masking.py covers these, but
	// the SaaS API's slog handler also writes credentials at request-
	// dump time (e.g. when a webhook handler logs forwarded headers).
	// Mirror the regex shape so the same secrets are masked on both
	// sides.
	regexp.MustCompile(`(?i)Authorization['"]?\s*[:=]\s*['"]?(?:Bearer|Basic)\s+[^\s'"]{8,}`),                                                  // Authorization: Bearer/Basic
	regexp.MustCompile(`(?i)X-Scope-OrgID['"]?\s*[:=]\s*['"]?[^\s'"]{4,}`),                                                                     // Mimir/Tempo multi-tenant header
	regexp.MustCompile(`(?i)SIGNOZ-API-KEY['"]?\s*[:=]\s*['"]?[^\s'"]{8,}`),                                                                    // SigNoz proprietary header
	regexp.MustCompile(`(?i)(?:MG_MIMIR_TOKEN|MG_MIMIR_TENANT_ID)['"]?\s*[:=]\s*['"]?[^\s'"]{4,}`),                                             // Mimir env vars
	regexp.MustCompile(`(?i)(?:MG_TEMPO_TOKEN|MG_TEMPO_BASIC_AUTH|MG_TEMPO_TENANT_ID)['"]?\s*[:=]\s*['"]?[^\s'"]{4,}`),                         // Tempo env vars
	regexp.MustCompile(`(?i)MG_SIGNOZ_API_KEY['"]?\s*[:=]\s*['"]?[^\s'"]{8,}`),                                                                 // SigNoz env var
	regexp.MustCompile(`(?i)(?:MG_DD_API_KEY|MG_DD_APP_KEY|MG_PROM_TOKEN|MG_PROM_BASIC_AUTH)['"]?\s*[:=]\s*['"]?[^\s'"]{8,}`),                  // Wave-2 LCFL env vars (back-fill: not previously masked Go-side)
	regexp.MustCompile(`(?i)MG_GCP_SA_JSON['"]?\s*[:=]\s*['"]?.{8,}`),                                                                          // GCP service-account JSON can contain quotes/spaces
	regexp.MustCompile(`(?i)(?:AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY|AWS_SESSION_TOKEN|AZURE_CLIENT_SECRET)['"]?\s*[:=]\s*['"]?[^\s'"]{8,}`), // LCFL cloud-provider env vars
	// P5-ADMIN-001: the admin shared secret in env-var (ADMIN_API_SECRET=…)
	// and HTTP-header (X-Admin-Secret: …) forms. Targets only the `-Secret`
	// key so the non-secret X-Admin-User-ID header stays readable for audit.
	regexp.MustCompile(`(?i)(?:ADMIN_API_SECRET|X-Admin-Secret)['"]?\s*[:=]\s*['"]?[^\s'"]{4,}`),
	regexp.MustCompile(`(?i)(?:MG_SCAN_RECEIPT|X-MG-Scan-Receipt)['"]?\s*[:=]\s*['"]?mgr_[a-f0-9]{32,}`),
	regexp.MustCompile(`(?i)mgr_[a-f0-9]{32,}`),
}

// sensitiveKeys are attribute keys whose values should always be masked.
var sensitiveKeys = map[string]bool{
	"stripe_customer":    true,
	"stripe_customer_id": true,
	"license_key":        true,
	"secret_key":         true,
	"receipt":            true,
	"upload_receipt":     true,
}

// MaskingHandler wraps an slog.Handler to redact sensitive values from log output.
// It acts as a defense-in-depth layer — even if code accidentally logs a full
// license key or Stripe ID, the masking handler truncates it before it reaches stdout.
type MaskingHandler struct {
	inner slog.Handler
}

// NewMaskingHandler wraps an existing slog.Handler with sensitive value masking.
func NewMaskingHandler(inner slog.Handler) *MaskingHandler {
	return &MaskingHandler{inner: inner}
}

func (h *MaskingHandler) Enabled(ctx context.Context, level slog.Level) bool {
	return h.inner.Enabled(ctx, level)
}

func (h *MaskingHandler) Handle(ctx context.Context, r slog.Record) error {
	// Clone the record with masked attributes
	masked := slog.NewRecord(r.Time, r.Level, maskString(r.Message), r.PC)
	r.Attrs(func(a slog.Attr) bool {
		masked.AddAttrs(maskAttr(a))
		return true
	})
	return h.inner.Handle(ctx, masked)
}

func (h *MaskingHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	maskedAttrs := make([]slog.Attr, len(attrs))
	for i, a := range attrs {
		maskedAttrs[i] = maskAttr(a)
	}
	return &MaskingHandler{inner: h.inner.WithAttrs(maskedAttrs)}
}

func (h *MaskingHandler) WithGroup(name string) slog.Handler {
	return &MaskingHandler{inner: h.inner.WithGroup(name)}
}

// maskAttr recursively masks sensitive values in slog attributes.
func maskAttr(a slog.Attr) slog.Attr {
	// Handle groups recursively
	if a.Value.Kind() == slog.KindGroup {
		attrs := a.Value.Group()
		masked := make([]slog.Attr, len(attrs))
		for i, ga := range attrs {
			masked[i] = maskAttr(ga)
		}
		return slog.Attr{Key: a.Key, Value: slog.GroupValue(masked...)}
	}

	// Check if the key itself is sensitive
	if sensitiveKeys[strings.ToLower(a.Key)] {
		if s := a.Value.String(); len(s) > 8 {
			return slog.String(a.Key, s[:8]+"***")
		}
		return slog.String(a.Key, "***")
	}

	// Check string values against sensitive patterns
	if a.Value.Kind() == slog.KindString {
		return slog.String(a.Key, maskString(a.Value.String()))
	}

	return a
}

// maskString replaces any sensitive patterns found in a string.
func maskString(s string) string {
	for _, pat := range sensitivePatterns {
		s = pat.ReplaceAllStringFunc(s, func(match string) string {
			if len(match) > 8 {
				return match[:8] + "***"
			}
			return "***"
		})
	}
	return s
}

// SafePrefix returns the first 8 chars of a sensitive string for logging.
// Use this for explicit masking at call sites (defense in depth alongside MaskingHandler).
func SafePrefix(key string) string {
	if len(key) <= 8 {
		return "***"
	}
	return key[:8] + "..."
}
