package license

import (
	"testing"
	"time"
)

func TestEffectiveTier(t *testing.T) {
	now := time.Date(2026, 5, 24, 12, 0, 0, 0, time.UTC)
	ptr := func(d time.Duration) *time.Time { t := now.Add(d); return &t }

	cases := []struct {
		name          string
		tier          Tier
		paymentStatus string
		pastDueSince  *time.Time
		graceUntil    *time.Time
		want          Tier
	}{
		{"credits unaffected", TierCredits, "active", nil, nil, TierCredits},
		{"basic unaffected", TierBasic, "past_due", ptr(-30 * 24 * time.Hour), nil, TierBasic},
		{"active enterprise keeps enterprise", TierEnterprise, "active", nil, nil, TierEnterprise},
		{"legacy pro is enterprise-equivalent", Tier("pro"), "active", nil, nil, TierEnterprise},
		{"enterprise nil-status keeps enterprise", TierEnterprise, "", nil, nil, TierEnterprise},

		// Past-due dunning window (7 days).
		{"past_due within window keeps enterprise", TierEnterprise, "past_due", ptr(-6 * 24 * time.Hour), nil, TierEnterprise},
		{"past_due at window boundary keeps enterprise", TierEnterprise, "past_due", ptr(-DunningWindow), nil, TierEnterprise},
		{"past_due beyond window downgrades", TierEnterprise, "past_due", ptr(-8 * 24 * time.Hour), nil, TierCredits},
		{"legacy pro past_due beyond window downgrades", Tier("pro"), "past_due", ptr(-8 * 24 * time.Hour), nil, TierCredits},
		{"past_due nil since keeps enterprise", TierEnterprise, "past_due", nil, nil, TierEnterprise},

		// Canceled grace window.
		{"canceled in grace keeps enterprise", TierEnterprise, "canceled", nil, ptr(2 * 24 * time.Hour), TierEnterprise},
		{"canceled past grace downgrades", TierEnterprise, "canceled", nil, ptr(-1 * time.Hour), TierCredits},
		{"canceled nil grace keeps enterprise", TierEnterprise, "canceled", nil, nil, TierEnterprise},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := EffectiveTier(tc.tier, tc.paymentStatus, tc.pastDueSince, tc.graceUntil, now)
			if got != tc.want {
				t.Fatalf("EffectiveTier(%s,%s) = %s, want %s", tc.tier, tc.paymentStatus, got, tc.want)
			}
		})
	}
}
