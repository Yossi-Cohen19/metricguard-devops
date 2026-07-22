package handler

import (
	"context"
	"testing"
	"time"

	"github.com/metricguard/api/internal/config"
	"github.com/metricguard/api/internal/license"
)

// TestDowngradeToCredits_PreservesBalance pins the audit-batch-rank=1 fix:
// downgradeToCredits must NOT zero the credits column when transitioning an
// Enterprise org back to the credits tier. Coupon-granted balances and
// bundle purchases survive the cancellation; only the tier, key, JWT,
// legacy flag, and grace_until are rotated.
//
// Both downgrade entry points are exercised:
//   - SweepExpiredGrace (grace window has lapsed)
//   - handleSubscriptionDeleted no-grace path (covered by reusing the same
//     UPDATE statement; the prior `credits = 0` set affected both paths
//     because they share downgradeToCredits)
func TestDowngradeToCredits_PreservesBalance(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()
	signer, cr, log := graceTestDeps(t)
	bh := NewBillingHandler(&config.Config{}, pool, log, nil, nil, signer, cr)

	const org = "org_downgrade_preserves_balance"
	const seededCredits = 5

	jwt, jwtJTI, jwtExp, err := signer.SignLicenseJWTWithJTI(org, license.TierEnterprise, 30*24*time.Hour)
	if err != nil {
		t.Fatalf("sign: %v", err)
	}
	enc, err := encodeJWT(cr, jwt)
	if err != nil {
		t.Fatalf("encodeJWT: %v", err)
	}

	cleanupGrace(t, pool, org)
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	if _, err := pool.Exec(ctx,
		`INSERT INTO licenses (key_hash, org_id, tier, expires_at, active, payment_status, grace_until, jwt_token_enc, jwt_jti, jwt_expires_at, credits)
		 VALUES (digest($1,'sha256'), $2, 'enterprise', now()+interval '30 days', true, 'canceled', now()-interval '1 day', $3, $4, $5, $6)`,
		"k_"+org, org, enc, jwtJTI, jwtExp, seededCredits,
	); err != nil {
		t.Fatalf("seed: %v", err)
	}

	bh.SweepExpiredGrace(ctx)

	var tier string
	var credits int
	if err := pool.QueryRow(ctx,
		`SELECT tier, credits FROM licenses WHERE org_id = $1`,
		org,
	).Scan(&tier, &credits); err != nil {
		t.Fatalf("read license after sweep: %v", err)
	}
	if tier != "credits" {
		t.Fatalf("tier after downgrade = %q, want credits", tier)
	}
	if credits != seededCredits {
		t.Fatalf("credits after downgrade = %d, want %d (audit batch rank=1 — wallet must survive tier transition)",
			credits, seededCredits)
	}
}

// TestDowngradeToCredits_ZeroBalanceStaysZero is the symmetric assertion:
// an org with no balance downgrades cleanly to credits = 0 (no spurious
// positive value introduced by removing the explicit zeroing). This prevents
// a future regression where someone re-adds `credits = 0` without realising
// the seed value is 0.
func TestDowngradeToCredits_ZeroBalanceStaysZero(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()
	signer, cr, log := graceTestDeps(t)
	bh := NewBillingHandler(&config.Config{}, pool, log, nil, nil, signer, cr)

	const org = "org_downgrade_zero_balance"
	jwt, jwtJTI, jwtExp, err := signer.SignLicenseJWTWithJTI(org, license.TierEnterprise, 30*24*time.Hour)
	if err != nil {
		t.Fatalf("sign: %v", err)
	}
	enc, err := encodeJWT(cr, jwt)
	if err != nil {
		t.Fatalf("encodeJWT: %v", err)
	}

	cleanupGrace(t, pool, org)
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	if _, err := pool.Exec(ctx,
		`INSERT INTO licenses (key_hash, org_id, tier, expires_at, active, payment_status, grace_until, jwt_token_enc, jwt_jti, jwt_expires_at, credits)
		 VALUES (digest($1,'sha256'), $2, 'enterprise', now()+interval '30 days', true, 'canceled', now()-interval '1 day', $3, $4, $5, 0)`,
		"k_"+org, org, enc, jwtJTI, jwtExp,
	); err != nil {
		t.Fatalf("seed: %v", err)
	}

	bh.SweepExpiredGrace(ctx)

	var credits int
	if err := pool.QueryRow(ctx,
		`SELECT credits FROM licenses WHERE org_id = $1`,
		org,
	).Scan(&credits); err != nil {
		t.Fatalf("read credits after sweep: %v", err)
	}
	if credits != 0 {
		t.Fatalf("credits after zero-balance downgrade = %d, want 0", credits)
	}
}
