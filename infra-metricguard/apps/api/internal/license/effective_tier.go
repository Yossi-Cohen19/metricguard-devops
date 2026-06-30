package license

import "time"

// DunningWindow is how long a past-due Enterprise subscription retains
// Enterprise access before its effective tier downgrades to credits. It mirrors
// the 7-day cancel grace window so "paid-through" is one consistent concept
// across the past_due and canceled lifecycle states (BILLING-002).
const DunningWindow = 7 * 24 * time.Hour

// EffectiveTier computes the tier the API should actually honor right now from
// the stored tier and the billing-lifecycle fields, so auth, the upload gate,
// and JWT refresh all share one definition (BILLING-002). Without this, a
// failed Enterprise subscription (payment_status='past_due') or a canceled one
// past its grace window keeps uploading and minting Enterprise JWTs until a
// later Stripe event or the daily sweeper happens to demote it.
//
// Only Enterprise is subject to downgrade; every other tier is returned
// unchanged. Downgrade to credits happens when:
//   - payment_status='past_due'  AND now > past_due_since + DunningWindow, or
//   - payment_status='canceled'  AND now > grace_until.
//
// `now` is injected for testability. Nil pastDueSince/graceUntil are treated as
// "no cutoff reached yet" (in-grace), matching the prior refresh behavior.
func EffectiveTier(tier Tier, paymentStatus string, pastDueSince, graceUntil *time.Time, now time.Time) Tier {
	tier = CanonicalTier(tier)
	if tier != TierEnterprise {
		return tier
	}
	switch paymentStatus {
	case "past_due":
		if pastDueSince != nil && now.After(pastDueSince.Add(DunningWindow)) {
			return TierCredits
		}
	case "canceled":
		if graceUntil != nil && now.After(*graceUntil) {
			return TierCredits
		}
	}
	return tier
}
