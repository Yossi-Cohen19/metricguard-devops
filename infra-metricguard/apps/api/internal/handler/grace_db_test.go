package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/metricguard/api/internal/config"
	"github.com/metricguard/api/internal/crypto"
	"github.com/metricguard/api/internal/license"
)

// graceTestDeps builds a shared signer + crypto so a seeded encrypted JWT is
// decryptable by both the billing sweeper and the license handler.
func graceTestDeps(t *testing.T) (*license.Signer, *crypto.Crypto, *slog.Logger) {
	t.Helper()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	signer, err := license.GenerateDevSigner(log)
	if err != nil {
		t.Fatalf("GenerateDevSigner: %v", err)
	}
	cr, err := crypto.New(map[string][]byte{"v1": bytes.Repeat([]byte{0x55}, 32)}, "v1")
	if err != nil {
		t.Fatalf("crypto.New: %v", err)
	}
	return signer, cr, log
}

// cleanupGrace removes any prior state for org and registers teardown.
func cleanupGrace(t *testing.T, pool *pgxpool.Pool, org string) {
	t.Helper()
	ctx := context.Background()
	del := func() {
		_, _ = pool.Exec(ctx, `DELETE FROM license_revocation_gaps WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM revoked_jwts WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, org)
	}
	del()
	t.Cleanup(del)
}

// TestGraceSweep_DemotesExpiredGrace proves SweepExpiredGrace reads grace_until
// and demotes a cancelled Enterprise org once grace has lapsed: tier→credits,
// grace_until cleared, and the old Enterprise jti revoked.
func TestGraceSweep_DemotesExpiredGrace(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()
	signer, cr, log := graceTestDeps(t)
	bh := NewBillingHandler(&config.Config{}, pool, log, nil, nil, signer, cr)

	const org = "org_gracesweep"
	jwt, jti, jwtExp, err := signer.SignLicenseJWTWithJTI(org, license.TierEnterprise, 30*24*time.Hour)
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
		`INSERT INTO licenses (key_hash, org_id, tier, expires_at, active, payment_status, grace_until, jwt_token_enc, jwt_jti, jwt_expires_at)
		 VALUES (digest($1,'sha256'), $2, 'enterprise', now()+interval '30 days', true, 'canceled', now()-interval '1 day', $3, $4, $5)`,
		"k_"+org, org, enc, jti, jwtExp,
	); err != nil {
		t.Fatalf("seed: %v", err)
	}

	bh.SweepExpiredGrace(ctx)

	var tier string
	var grUntil *time.Time
	if err := pool.QueryRow(ctx, `SELECT tier, grace_until FROM licenses WHERE org_id = $1`, org).Scan(&tier, &grUntil); err != nil {
		t.Fatalf("read license: %v", err)
	}
	if tier != "credits" {
		t.Fatalf("tier after sweep = %q, want credits", tier)
	}
	if grUntil != nil {
		t.Fatalf("grace_until after sweep = %v, want NULL", grUntil)
	}
	if jti != "" {
		var revoked bool
		if err := pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM revoked_jwts WHERE jti = $1)`, jti).Scan(&revoked); err != nil {
			t.Fatalf("check revoked: %v", err)
		}
		if !revoked {
			t.Fatalf("old enterprise jti %q not revoked after sweep", jti)
		}
	}
}

// TestGraceSweep_KeepsInGraceOrg proves an org still inside its grace window
// (grace_until in the future) is left on Enterprise.
func TestGraceSweep_KeepsInGraceOrg(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()
	signer, cr, log := graceTestDeps(t)
	bh := NewBillingHandler(&config.Config{}, pool, log, nil, nil, signer, cr)

	const org = "org_gracekeep"
	cleanupGrace(t, pool, org)
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	if _, err := pool.Exec(ctx,
		`INSERT INTO licenses (key_hash, org_id, tier, expires_at, active, payment_status, grace_until)
		 VALUES (digest($1,'sha256'), $2, 'enterprise', now()+interval '30 days', true, 'canceled', now()+interval '5 days')`,
		"k_"+org, org,
	); err != nil {
		t.Fatalf("seed: %v", err)
	}

	bh.SweepExpiredGrace(ctx)

	var tier string
	if err := pool.QueryRow(ctx, `SELECT tier FROM licenses WHERE org_id = $1`, org).Scan(&tier); err != nil {
		t.Fatalf("read license: %v", err)
	}
	if tier != "enterprise" {
		t.Fatalf("in-grace org tier = %q, want enterprise (must not demote before grace lapses)", tier)
	}
}

// TestRefresh_GraceLapsed_DemotesToCredits proves /license/refresh refuses to
// re-mint an Enterprise JWT once grace has lapsed (a cancelled org cannot
// refresh its way back to Enterprise between sweeps).
func TestRefresh_GraceLapsed_DemotesToCredits(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()
	signer, cr, log := graceTestDeps(t)
	lh := NewLicenseHandler(pool, log, signer, nil, cr)

	const org = "org_refreshlapsed"
	const rawKey = "mg_ent_refreshlapsed"
	cleanupGrace(t, pool, org)
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	if _, err := pool.Exec(ctx,
		`INSERT INTO licenses (key_hash, org_id, tier, expires_at, active, payment_status, grace_until)
		 VALUES (digest($1,'sha256'), $2, 'enterprise', now()+interval '30 days', true, 'canceled', now()-interval '1 hour')`,
		rawKey, org,
	); err != nil {
		t.Fatalf("seed: %v", err)
	}

	if got := refreshTier(t, lh, rawKey); got != "credits" {
		t.Fatalf("refresh tier with lapsed grace = %q, want credits", got)
	}
}

// TestRefresh_InGrace_KeepsEnterprise proves an org still within its grace
// window keeps refreshing Enterprise (paid-through-period-end behavior).
func TestRefresh_InGrace_KeepsEnterprise(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()
	signer, cr, log := graceTestDeps(t)
	lh := NewLicenseHandler(pool, log, signer, nil, cr)

	const org = "org_refreshingrace"
	const rawKey = "mg_ent_refreshingrace"
	cleanupGrace(t, pool, org)
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	if _, err := pool.Exec(ctx,
		`INSERT INTO licenses (key_hash, org_id, tier, expires_at, active, payment_status, grace_until)
		 VALUES (digest($1,'sha256'), $2, 'enterprise', now()+interval '30 days', true, 'canceled', now()+interval '5 days')`,
		rawKey, org,
	); err != nil {
		t.Fatalf("seed: %v", err)
	}

	if got := refreshTier(t, lh, rawKey); got != "enterprise" {
		t.Fatalf("refresh tier in-grace = %q, want enterprise", got)
	}
}

func refreshTier(t *testing.T, lh *LicenseHandler, rawKey string) string {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/license/refresh", bytes.NewReader([]byte(`{"license_key":"`+rawKey+`"}`)))
	rec := httptest.NewRecorder()
	lh.Refresh(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("Refresh: got %d want 200 (%s)", rec.Code, rec.Body.String())
	}
	var resp struct {
		Tier string `json:"tier"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode refresh resp: %v (%s)", err, rec.Body.String())
	}
	return resp.Tier
}
