package handler

import (
	"strings"
	"testing"
)

// P5-ADMIN-011 (Batch D): every admin mutation requires a client-minted
// action_id (idempotency key) and a non-empty reason. validateMutationCommon
// is the pure guard, unit-tested without a DB.
func TestValidateMutationCommon(t *testing.T) {
	const validID = "11111111-2222-3333-4444-555555555555"
	cases := []struct {
		name     string
		actionID string
		reason   string
		wantErr  bool
	}{
		{"valid", validID, "customer requested disable", false},
		{"empty action_id", "", "reason", true},
		{"whitespace action_id", "   ", "reason", true},
		{"too-short action_id", "abc", "reason", true},
		{"empty reason", validID, "", true},
		{"whitespace reason", validID, "   ", true},
		{"reason too long", validID, strings.Repeat("x", 1001), true},
		{"reason at max", validID, strings.Repeat("x", 1000), false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := validateMutationCommon(tc.actionID, tc.reason)
			if tc.wantErr && err == nil {
				t.Fatalf("expected error, got nil")
			}
			if !tc.wantErr && err != nil {
				t.Fatalf("expected no error, got %v", err)
			}
		})
	}
}

func TestValidateCreditDelta(t *testing.T) {
	cases := []struct {
		delta   int
		wantErr bool
	}{
		{100, false}, {-50, false}, {1_000_000, false}, {-1_000_000, false},
		{0, true}, {1_000_001, true}, {-1_000_001, true},
	}
	for _, tc := range cases {
		if err := validateCreditDelta(tc.delta); (err != nil) != tc.wantErr {
			t.Fatalf("validateCreditDelta(%d) err=%v, wantErr=%v", tc.delta, err, tc.wantErr)
		}
	}
}

func TestValidateLicenseTier(t *testing.T) {
	for _, ok := range []string{"enterprise", "credits"} {
		if err := validateLicenseTier(ok); err != nil {
			t.Fatalf("validateLicenseTier(%q) unexpected error: %v", ok, err)
		}
	}
	for _, bad := range []string{"", "pro", "basic", "free", "ENTERPRISE", "random"} {
		if err := validateLicenseTier(bad); err == nil {
			t.Fatalf("validateLicenseTier(%q) expected error", bad)
		}
	}
}

func TestShouldRotateAdminLicenseKey(t *testing.T) {
	cases := []struct {
		name        string
		currentTier string
		targetTier  string
		clerkKey    string
		canRotate   bool
		want        bool
	}{
		{"sync disabled", "credits", "enterprise", "mg_credits_old", false, false},
		{"tier change rotates", "credits", "enterprise", "mg_credits_old", true, true},
		{"enterprise with credits key rotates", "enterprise", "enterprise", "mg_credits_old", true, true},
		{"enterprise with missing key rotates", "enterprise", "enterprise", "", true, true},
		{"enterprise with enterprise key stays", "enterprise", "enterprise", "mg_ent_current", true, false},
		{"credits with credits key stays", "credits", "credits", "mg_credits_current", true, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := shouldRotateAdminLicenseKey(tc.currentTier, tc.targetTier, tc.clerkKey, tc.canRotate)
			if got != tc.want {
				t.Fatalf("shouldRotateAdminLicenseKey() = %v, want %v", got, tc.want)
			}
		})
	}
}

func intptr(n int) *int { return &n }

func TestValidateCouponInput(t *testing.T) {
	cases := []struct {
		name    string
		code    string
		credits int
		days    int
		max     *int
		wantErr bool
	}{
		{"valid", "LAUNCH50", 3, 30, nil, false},
		{"underscore + dash ok", "MG_2026-Q1", 3, 30, nil, false},
		{"max positive ok", "OK1xyz", 3, 30, intptr(5), false},
		{"code too short", "ab", 3, 30, nil, true},
		{"code too long", strings.Repeat("a", 65), 3, 30, nil, true},
		{"code with space", "BAD CODE", 3, 30, nil, true},
		{"code with symbol", "BAD$CODE", 3, 30, nil, true},
		{"credits zero", "OK1xyz", 0, 30, nil, true},
		{"credits over cap", "OK1xyz", 100001, 30, nil, true},
		{"days zero", "OK1xyz", 3, 0, nil, true},
		{"days over cap", "OK1xyz", 3, 3651, nil, true},
		{"max zero", "OK1xyz", 3, 30, intptr(0), true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := validateCouponInput(tc.code, tc.credits, tc.days, tc.max)
			if (err != nil) != tc.wantErr {
				t.Fatalf("validateCouponInput(%q,%d,%d) err=%v, wantErr=%v", tc.code, tc.credits, tc.days, err, tc.wantErr)
			}
		})
	}
}

// The coupon revocation route takes its code from a URL segment, so the shared
// shape check is what stops a path-ish or unbounded segment from reaching the
// query. Pure — no DB needed.
func TestValidateCouponCode_RejectsPathishSegments(t *testing.T) {
	cases := []struct {
		name    string
		code    string
		wantErr bool
	}{
		{"plain", "METRICGUARD-BETA", false},
		{"underscore", "G1_REVOKE_PROBE", false},
		{"lower case ok", "metricguard-beta", false},
		{"empty", "", true},
		{"traversal", "../admin", true},
		{"nested path", "FOO/stats", true},
		{"encoded slash remnant", "FOO%2Fstats", true},
		{"sql-ish", "FOO' OR '1'='1", true},
		{"too long", strings.Repeat("A", 65), true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := validateCouponCode(tc.code)
			if (err != nil) != tc.wantErr {
				t.Fatalf("validateCouponCode(%q) err=%v, wantErr=%v", tc.code, err, tc.wantErr)
			}
		})
	}
}
