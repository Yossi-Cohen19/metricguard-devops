package handler

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stripe/stripe-go/v82"

	"github.com/metricguard/api/internal/config"
	"github.com/metricguard/api/internal/license"
)

func TestLicenseRegenerateRevokesAfterAtomicLicenseRotation_DB(t *testing.T) {
	pool := b1TestPool(t)
	t.Cleanup(pool.Close)
	ctx := context.Background()
	signer, cr, log := graceTestDeps(t)
	handler := NewLicenseHandler(pool, log, signer, nil, cr)

	const orgID = "org_regenerate_lock_order"
	cleanupGrace(t, pool, orgID)
	if _, err := pool.Exec(ctx,
		`INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, orgID,
	); err != nil {
		t.Fatalf("seed org: %v", err)
	}
	oldJWT, oldExpiry, err := signer.SignLicenseJWT(
		orgID, license.TierEnterprise, 30*24*time.Hour,
	)
	if err != nil {
		t.Fatalf("sign predecessor jwt: %v", err)
	}
	oldJTI, err := license.ExtractJTI(oldJWT)
	if err != nil {
		t.Fatalf("extract predecessor jti: %v", err)
	}
	oldJWTEnc, err := encodeJWT(cr, oldJWT)
	if err != nil {
		t.Fatalf("encrypt predecessor jwt: %v", err)
	}
	oldKeyHash := license.HashKey("mg_ent_regenerate_lock_order")
	if _, err := pool.Exec(ctx,
		`INSERT INTO licenses (
		   key_hash, org_id, tier, expires_at, active,
		   jwt_token_enc, jwt_expires_at, payment_status
		 ) VALUES ($1, $2, 'enterprise', NOW() + INTERVAL '30 days', TRUE,
		           $3, $4, 'active')`,
		oldKeyHash, orgID, oldJWTEnc, oldExpiry,
	); err != nil {
		t.Fatalf("seed license: %v", err)
	}

	req := httptest.NewRequest(http.MethodPost, "/api/v1/license/regenerate", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, orgID))
	rec := httptest.NewRecorder()
	handler.Regenerate(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("regenerate status=%d body=%s", rec.Code, rec.Body.String())
	}

	var reason string
	var sequence int64
	if err := pool.QueryRow(ctx,
		`SELECT reason, sequence FROM revoked_jwts WHERE jti = $1`, oldJTI,
	).Scan(&reason, &sequence); err != nil {
		t.Fatalf("read predecessor revocation: %v", err)
	}
	if reason != "license_rotation" || sequence <= 0 {
		t.Fatalf("predecessor revocation reason=%q sequence=%d", reason, sequence)
	}
	var newKeyHash, newJWTEnc []byte
	if err := pool.QueryRow(ctx,
		`SELECT key_hash, jwt_token_enc FROM licenses WHERE org_id = $1`, orgID,
	).Scan(&newKeyHash, &newJWTEnc); err != nil {
		t.Fatalf("read rotated license: %v", err)
	}
	if bytes.Equal(newKeyHash, oldKeyHash) || bytes.Equal(newJWTEnc, oldJWTEnc) {
		t.Fatal("license key/JWT did not rotate atomically")
	}
	var generation int64
	if err := pool.QueryRow(ctx,
		`SELECT generation FROM revocation_snapshot_state WHERE singleton = TRUE`,
	).Scan(&generation); err != nil {
		t.Fatalf("read revocation generation: %v", err)
	}
	if generation < sequence {
		t.Fatalf("generation=%d is below committed revocation sequence=%d", generation, sequence)
	}

	// Same credential is now inside the 24-hour rotation cooldown. The retry
	// must not add a second revocation or partially rotate the license again.
	retry := httptest.NewRequest(http.MethodPost, "/api/v1/license/regenerate", nil)
	retry = retry.WithContext(context.WithValue(retry.Context(), orgIDKey, orgID))
	retryRec := httptest.NewRecorder()
	handler.Regenerate(retryRec, retry)
	if retryRec.Code != http.StatusTooManyRequests {
		t.Fatalf("cooldown retry status=%d body=%s", retryRec.Code, retryRec.Body.String())
	}
	var count int
	if err := pool.QueryRow(ctx,
		`SELECT COUNT(*) FROM revoked_jwts WHERE org_id = $1`, orgID,
	).Scan(&count); err != nil {
		t.Fatalf("count retry revocations: %v", err)
	}
	if count != 1 {
		t.Fatalf("cooldown retry produced %d revocations, want 1", count)
	}
}

func TestBillingUpgradeAndImmediateDowngradeRevokeInLicenseLockOrder_DB(t *testing.T) {
	pool := b1TestPool(t)
	t.Cleanup(pool.Close)
	ctx := context.Background()
	signer, cr, log := graceTestDeps(t)
	handler := NewBillingHandler(&config.Config{}, pool, log, nil, nil, signer, cr)

	const orgID = "org_billing_revocation_lock_order"
	cleanupGrace(t, pool, orgID)
	if _, err := pool.Exec(ctx,
		`INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, orgID,
	); err != nil {
		t.Fatalf("seed org: %v", err)
	}
	creditsJWT, creditsExpiry, err := signer.SignLicenseJWT(
		orgID, license.TierCredits, 30*24*time.Hour,
	)
	if err != nil {
		t.Fatalf("sign credits predecessor: %v", err)
	}
	creditsJTI, err := license.ExtractJTI(creditsJWT)
	if err != nil {
		t.Fatalf("extract credits predecessor jti: %v", err)
	}
	creditsJWTEnc, err := encodeJWT(cr, creditsJWT)
	if err != nil {
		t.Fatalf("encrypt credits predecessor: %v", err)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO licenses (
		   key_hash, org_id, tier, expires_at, active,
		   jwt_token_enc, jwt_expires_at, payment_status
		 ) VALUES (digest('credits-lock-order', 'sha256'), $1, 'credits',
		           NOW() + INTERVAL '30 days', TRUE, $2, $3, 'active')`,
		orgID, creditsJWTEnc, creditsExpiry,
	); err != nil {
		t.Fatalf("seed credits license: %v", err)
	}

	upgradeTx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin upgrade: %v", err)
	}
	if _, err := handler.handleSubscriptionUpgrade(
		ctx,
		upgradeTx,
		orgID,
		stripe.CheckoutSession{Customer: &stripe.Customer{ID: "cus_lock_order"}},
	); err != nil {
		_ = upgradeTx.Rollback(ctx)
		t.Fatalf("upgrade: %v", err)
	}
	if err := upgradeTx.Commit(ctx); err != nil {
		t.Fatalf("commit upgrade: %v", err)
	}

	var upgradeReason string
	var upgradeSequence int64
	if err := pool.QueryRow(ctx,
		`SELECT reason, sequence FROM revoked_jwts WHERE jti = $1`, creditsJTI,
	).Scan(&upgradeReason, &upgradeSequence); err != nil {
		t.Fatalf("read upgrade revocation: %v", err)
	}
	if upgradeReason != "reupgrade_rotation" || upgradeSequence <= 0 {
		t.Fatalf("upgrade revocation reason=%q sequence=%d", upgradeReason, upgradeSequence)
	}
	var generationAfterUpgrade int64
	if err := pool.QueryRow(ctx,
		`SELECT generation FROM revocation_snapshot_state WHERE singleton = TRUE`,
	).Scan(&generationAfterUpgrade); err != nil {
		t.Fatalf("read generation after upgrade: %v", err)
	}

	// A duplicate checkout reaches the already-enterprise belt after taking the
	// same license lock. It must not rotate again, consume a committed cursor,
	// or create another revocation.
	duplicateTx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin duplicate upgrade: %v", err)
	}
	duplicatePostCommit, err := handler.handleSubscriptionUpgrade(
		ctx,
		duplicateTx,
		orgID,
		stripe.CheckoutSession{Customer: &stripe.Customer{ID: "cus_lock_order"}},
	)
	if err != nil {
		_ = duplicateTx.Rollback(ctx)
		t.Fatalf("duplicate upgrade: %v", err)
	}
	if duplicatePostCommit != nil {
		_ = duplicateTx.Rollback(ctx)
		t.Fatal("duplicate upgrade unexpectedly returned post-commit rotation work")
	}
	if err := duplicateTx.Commit(ctx); err != nil {
		t.Fatalf("commit duplicate upgrade: %v", err)
	}
	var revocationCount int
	var generationAfterDuplicate int64
	if err := pool.QueryRow(ctx,
		`SELECT COUNT(*) FROM revoked_jwts WHERE org_id = $1`, orgID,
	).Scan(&revocationCount); err != nil {
		t.Fatalf("count revocations after duplicate upgrade: %v", err)
	}
	if err := pool.QueryRow(ctx,
		`SELECT generation FROM revocation_snapshot_state WHERE singleton = TRUE`,
	).Scan(&generationAfterDuplicate); err != nil {
		t.Fatalf("read generation after duplicate upgrade: %v", err)
	}
	if revocationCount != 1 || generationAfterDuplicate != generationAfterUpgrade {
		t.Fatalf(
			"duplicate upgrade changed revocations/generation: count=%d generation=%d, want 1/%d",
			revocationCount, generationAfterDuplicate, generationAfterUpgrade,
		)
	}

	var enterpriseJWTEnc []byte
	var tier string
	if err := pool.QueryRow(ctx,
		`SELECT tier, jwt_token_enc FROM licenses WHERE org_id = $1`, orgID,
	).Scan(&tier, &enterpriseJWTEnc); err != nil {
		t.Fatalf("read upgraded license: %v", err)
	}
	if tier != "enterprise" {
		t.Fatalf("tier after upgrade=%q, want enterprise", tier)
	}
	enterpriseJWT, err := decodeJWT(cr, enterpriseJWTEnc)
	if err != nil {
		t.Fatalf("decrypt enterprise jwt: %v", err)
	}
	enterpriseJTI, err := license.ExtractJTI(enterpriseJWT)
	if err != nil {
		t.Fatalf("extract enterprise jti: %v", err)
	}

	downgradeTx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin downgrade: %v", err)
	}
	if _, err := handler.downgradeToCredits(ctx, downgradeTx, orgID); err != nil {
		_ = downgradeTx.Rollback(ctx)
		t.Fatalf("immediate downgrade: %v", err)
	}
	if err := downgradeTx.Commit(ctx); err != nil {
		t.Fatalf("commit downgrade: %v", err)
	}

	var downgradeReason string
	var downgradeSequence int64
	if err := pool.QueryRow(ctx,
		`SELECT reason, sequence FROM revoked_jwts WHERE jti = $1`, enterpriseJTI,
	).Scan(&downgradeReason, &downgradeSequence); err != nil {
		t.Fatalf("read downgrade revocation: %v", err)
	}
	if downgradeReason != "subscription_canceled" || downgradeSequence <= upgradeSequence {
		t.Fatalf("downgrade revocation reason=%q sequence=%d; upgrade sequence=%d",
			downgradeReason, downgradeSequence, upgradeSequence)
	}
	if err := pool.QueryRow(ctx,
		`SELECT tier FROM licenses WHERE org_id = $1`, orgID,
	).Scan(&tier); err != nil {
		t.Fatalf("read downgraded tier: %v", err)
	}
	if tier != "credits" {
		t.Fatalf("tier after immediate downgrade=%q, want credits", tier)
	}
}
