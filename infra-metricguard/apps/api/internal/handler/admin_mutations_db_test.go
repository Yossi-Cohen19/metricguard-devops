package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/metricguard/api/internal/integration"
	"github.com/metricguard/api/internal/license"
)

// Phase 5 Batch D DB integration tests. Skipped unless MG_TEST_DB_DSN points at
// a migrated database (must include migration 032_admin_audit_log). Validates
// the mutation/idempotency/audit safety envelope end-to-end against real
// Postgres — neither `go test ./...` nor a no-DSN CI run exercises these, so a
// staging/EC2 DSN run is required before enabling admin mutations in prod.

func adminMutationRouter(h *AdminHandler) *chi.Mux {
	r := chi.NewRouter()
	r.Post("/api/v1/admin/orgs/{org_id}/set-active", h.SetOrgActive)
	r.Post("/api/v1/admin/orgs/{org_id}/adjust-credits", h.AdjustOrgCredits)
	r.Post("/api/v1/admin/orgs/{org_id}/grant-license", h.GrantLicense)
	r.Post("/api/v1/admin/coupons", h.CreateCoupon)
	r.Post("/api/v1/admin/coupons/{code}/set-active", h.SetCouponActive)
	r.Get("/api/v1/admin/audit-log", h.AuditLog)
	return r
}

type fakeAdminClerk struct {
	public  map[string]any
	private map[string]any
}

func (f *fakeAdminClerk) GetOrgMetadata(string) (integration.OrgMetadata, error) {
	return integration.OrgMetadata{PublicMetadata: f.public, PrivateMetadata: f.private}, nil
}

func (f *fakeAdminClerk) UpdateOrgOnUpgrade(_, tier, stripeCustomerID, licenseKey string) error {
	if f.public == nil {
		f.public = map[string]any{}
	}
	if f.private == nil {
		f.private = map[string]any{}
	}
	f.public["tier"] = tier
	f.public["stripe_customer_id"] = stripeCustomerID
	f.public["metricguard_license_key"] = nil
	f.public["metricguard_license_provisioned"] = licenseKey != ""
	f.private["metricguard_license_key"] = licenseKey
	return nil
}

func (f *fakeAdminClerk) UpdateOrgLicenseKey(_ string, licenseKey string) error {
	if f.private == nil {
		f.private = map[string]any{}
	}
	f.private["metricguard_license_key"] = licenseKey
	return nil
}

// adminPost posts a JSON body to an admin mutation route with the founder header.
func adminPost(t *testing.T, router *chi.Mux, path string, body map[string]any) *httptest.ResponseRecorder {
	t.Helper()
	b, _ := json.Marshal(body)
	req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(b))
	req.Header.Set("X-Admin-User-ID", "user_founder_test")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

func setActiveRouter(h *AdminHandler) *chi.Mux { return adminMutationRouter(h) }

func postSetActive(t *testing.T, router *chi.Mux, orgID, actionID, reason string, active bool) *httptest.ResponseRecorder {
	t.Helper()
	return adminPost(t, router, "/api/v1/admin/orgs/"+orgID+"/set-active",
		map[string]any{"action_id": actionID, "reason": reason, "active": active})
}

func TestAdminSetOrgActive_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()

	const org = "org_d_setactive_test"
	const key = "mg_ent_d_setactive_000000000000000000000000"
	_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	if _, err := pool.Exec(ctx,
		`INSERT INTO licenses (key_hash, org_id, tier, expires_at, active)
		 VALUES ($1, $2, 'enterprise', now() + interval '30 days', true)`,
		license.HashKey(key), org,
	); err != nil {
		t.Fatalf("seed license: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
	})

	h := NewAdminHandler(pool, slog.New(slog.NewTextHandler(io.Discard, nil)))
	router := setActiveRouter(h)

	const disableID = "d-setactive-disable-0001"

	// 1) Disable applies.
	rec := postSetActive(t, router, org, disableID, "customer requested suspension", false)
	if rec.Code != http.StatusOK {
		t.Fatalf("disable: status %d, body %s", rec.Code, rec.Body.String())
	}
	var active bool
	_ = pool.QueryRow(ctx, `SELECT active FROM licenses WHERE org_id = $1`, org).Scan(&active)
	if active {
		t.Fatal("expected active=false after disable")
	}

	// 2) Replaying the SAME action_id is an idempotent no-op (already_applied).
	rec = postSetActive(t, router, org, disableID, "customer requested suspension", false)
	if rec.Code != http.StatusOK {
		t.Fatalf("replay: status %d", rec.Code)
	}
	var replay struct {
		Applied        bool `json:"applied"`
		AlreadyApplied bool `json:"already_applied"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &replay)
	if replay.Applied || !replay.AlreadyApplied {
		t.Fatalf("replay should be already_applied; got %+v", replay)
	}
	// Exactly one audit row for the replayed action_id.
	var auditCount int
	_ = pool.QueryRow(ctx, `SELECT COUNT(*) FROM admin_audit_log WHERE action_id = $1`, disableID).Scan(&auditCount)
	if auditCount != 1 {
		t.Fatalf("expected exactly 1 audit row for the idempotent action, got %d", auditCount)
	}

	// 3) The audit row captured actor / reason / before-after.
	var (
		actor, reason string
		before, after []byte
	)
	if err := pool.QueryRow(ctx,
		`SELECT actor_user_id, reason, before_state, after_state FROM admin_audit_log WHERE action_id = $1`,
		disableID,
	).Scan(&actor, &reason, &before, &after); err != nil {
		t.Fatalf("read audit row: %v", err)
	}
	if actor != "user_founder_test" || reason != "customer requested suspension" {
		t.Fatalf("audit actor/reason mismatch: %q / %q", actor, reason)
	}
	// Assert the before/after state STRUCTURALLY — Postgres returns JSONB with
	// spaces (`{"active": true}`), so a byte-search for compact JSON is brittle.
	var beforeState, afterState struct {
		Active bool `json:"active"`
	}
	if err := json.Unmarshal(before, &beforeState); err != nil {
		t.Fatalf("unmarshal before_state %s: %v", before, err)
	}
	if err := json.Unmarshal(after, &afterState); err != nil {
		t.Fatalf("unmarshal after_state %s: %v", after, err)
	}
	if !beforeState.Active || afterState.Active {
		t.Fatalf("audit before/after mismatch: before.active=%v (want true) after.active=%v (want false)", beforeState.Active, afterState.Active)
	}

	// 4) Re-enable with a fresh action_id.
	rec = postSetActive(t, router, org, "d-setactive-enable-0001", "issue resolved", true)
	if rec.Code != http.StatusOK {
		t.Fatalf("re-enable: status %d", rec.Code)
	}
	_ = pool.QueryRow(ctx, `SELECT active FROM licenses WHERE org_id = $1`, org).Scan(&active)
	if !active {
		t.Fatal("expected active=true after re-enable")
	}

	// 5) The org-scoped audit-log read returns both actions.
	req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/audit-log?org_id="+org, nil)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("audit-log read: status %d", rec.Code)
	}
	var auditRows []map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &auditRows)
	if len(auditRows) != 2 {
		t.Fatalf("expected 2 audit rows for the org, got %d", len(auditRows))
	}
}

func TestAdminSetOrgActive_MissingOrg_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()

	h := NewAdminHandler(pool, slog.New(slog.NewTextHandler(io.Discard, nil)))
	router := setActiveRouter(h)

	rec := postSetActive(t, router, "org_does_not_exist_d_test", "d-missing-0001", "test", false)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("missing org: status %d, want 404", rec.Code)
	}
}

func seedOrgLicense(t *testing.T, pool *pgxpool.Pool, org, key string) {
	t.Helper()
	ctx := context.Background()
	_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `DELETE FROM revoked_jwts WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	if _, err := pool.Exec(ctx,
		`INSERT INTO licenses (key_hash, org_id, tier, expires_at, active, credits)
		 VALUES ($1, $2, 'credits', now() + interval '30 days', true, 10)`,
		license.HashKey(key), org,
	); err != nil {
		t.Fatalf("seed license: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM revoked_jwts WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
	})
}

func TestAdminAdjustCredits_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()

	const org = "org_d_credits_test"
	seedOrgLicense(t, pool, org, "mg_ent_d_credits_0000000000000000000000000000")
	router := adminMutationRouter(NewAdminHandler(pool, slog.New(slog.NewTextHandler(io.Discard, nil))))
	path := "/api/v1/admin/orgs/" + org + "/adjust-credits"

	// Grant +25 (seed is 10 → 35).
	rec := adminPost(t, router, path, map[string]any{"action_id": "d-credits-grant-1", "reason": "goodwill", "delta": 25})
	if rec.Code != http.StatusOK {
		t.Fatalf("grant: %d %s", rec.Code, rec.Body.String())
	}
	var credits int
	_ = pool.QueryRow(ctx, `SELECT credits FROM licenses WHERE org_id = $1`, org).Scan(&credits)
	if credits != 35 {
		t.Fatalf("after grant credits=%d, want 35", credits)
	}

	// Idempotent replay of the SAME action_id does not grant again.
	rec = adminPost(t, router, path, map[string]any{"action_id": "d-credits-grant-1", "reason": "goodwill", "delta": 25})
	_ = pool.QueryRow(ctx, `SELECT credits FROM licenses WHERE org_id = $1`, org).Scan(&credits)
	if credits != 35 {
		t.Fatalf("idempotent replay changed credits to %d, want 35", credits)
	}

	// Revoke -100 floors at 0 (never negative).
	rec = adminPost(t, router, path, map[string]any{"action_id": "d-credits-revoke-1", "reason": "refund clawback", "delta": -100})
	if rec.Code != http.StatusOK {
		t.Fatalf("revoke: %d", rec.Code)
	}
	_ = pool.QueryRow(ctx, `SELECT credits FROM licenses WHERE org_id = $1`, org).Scan(&credits)
	if credits != 0 {
		t.Fatalf("after revoke credits=%d, want 0 (floored)", credits)
	}

	// delta=0 is rejected.
	rec = adminPost(t, router, path, map[string]any{"action_id": "d-credits-zero-1", "reason": "x", "delta": 0})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("delta=0 status %d, want 400", rec.Code)
	}
}

func TestAdminGrantLicense_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()
	signer, cr, log := graceTestDeps(t)

	const org = "org_d_grant_test"
	const oldKey = "mg_credits_d_grant_000000000000000000000000"
	seedOrgLicense(t, pool, org, oldKey)
	oldJWT, oldJTI, oldJWTExp, err := signer.SignLicenseJWTWithJTI(org, license.TierCredits, time.Hour)
	if err != nil {
		t.Fatalf("sign old jwt: %v", err)
	}
	oldJWTEnc, err := encodeJWT(cr, oldJWT)
	if err != nil {
		t.Fatalf("encode old jwt: %v", err)
	}
	if _, err := pool.Exec(ctx,
		`UPDATE licenses SET jwt_token_enc = $1, jwt_jti = $2, jwt_expires_at = $3 WHERE org_id = $4`,
		oldJWTEnc, oldJTI, oldJWTExp, org,
	); err != nil {
		t.Fatalf("seed old jwt: %v", err)
	}
	clerk := &fakeAdminClerk{
		public:  map[string]any{"tier": "credits", "stripe_customer_id": ""},
		private: map[string]any{"metricguard_license_key": oldKey},
	}
	h := NewAdminHandler(pool, log)
	h.clerk = clerk
	h.signer = signer
	h.cr = cr
	router := adminMutationRouter(h)
	path := "/api/v1/admin/orgs/" + org + "/grant-license"

	rec := adminPost(t, router, path, map[string]any{"action_id": "d-grant-1", "reason": "manual enterprise onboarding", "tier": "enterprise"})
	if rec.Code != http.StatusOK {
		t.Fatalf("grant-license: %d %s", rec.Code, rec.Body.String())
	}
	var tier string
	var active bool
	_ = pool.QueryRow(ctx, `SELECT tier, active FROM licenses WHERE org_id = $1`, org).Scan(&tier, &active)
	if tier != "enterprise" || !active {
		t.Fatalf("after grant tier=%q active=%v, want enterprise/true", tier, active)
	}
	newKey, _ := clerk.private["metricguard_license_key"].(string)
	if !strings.HasPrefix(newKey, "mg_ent_") {
		t.Fatalf("Clerk private license key prefix = %q, want mg_ent_", newKey)
	}
	if clerk.public["tier"] != "enterprise" {
		t.Fatalf("Clerk public tier = %v, want enterprise", clerk.public["tier"])
	}
	var keyHash []byte
	if err := pool.QueryRow(ctx, `SELECT key_hash FROM licenses WHERE org_id = $1`, org).Scan(&keyHash); err != nil {
		t.Fatalf("read key_hash: %v", err)
	}
	if !bytes.Equal(keyHash, license.HashKey(newKey)) {
		t.Fatal("DB key_hash does not match Clerk private license key")
	}
	var revoked int
	if err := pool.QueryRow(ctx,
		`SELECT COUNT(*) FROM revoked_jwts WHERE org_id = $1 AND jti = $2`,
		org, oldJTI,
	).Scan(&revoked); err != nil {
		t.Fatalf("read revoked_jwts: %v", err)
	}
	if revoked != 1 {
		t.Fatalf("revoked_jwts for old jti = %d, want 1", revoked)
	}

	// Invalid tier rejected.
	rec = adminPost(t, router, path, map[string]any{"action_id": "d-grant-bad-1", "reason": "x", "tier": "platinum"})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("bad tier status %d, want 400", rec.Code)
	}
}

func TestAdminCreateCoupon_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()

	const code = "DTESTCOUPON1"
	_, _ = pool.Exec(ctx, `DELETE FROM coupons WHERE code = $1`, code)
	_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE action_id LIKE 'd-coupon-%'`)
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM coupons WHERE code = $1`, code)
		_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE action_id LIKE 'd-coupon-%'`)
	})
	router := adminMutationRouter(NewAdminHandler(pool, slog.New(slog.NewTextHandler(io.Discard, nil))))
	path := "/api/v1/admin/coupons"

	rec := adminPost(t, router, path, map[string]any{
		"action_id": "d-coupon-create-1", "reason": "launch promo",
		"code": code, "description": "Launch", "credits": 5, "expires_in_days": 30,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("create coupon: %d %s", rec.Code, rec.Body.String())
	}
	var credits int
	if err := pool.QueryRow(ctx, `SELECT credits FROM coupons WHERE code = $1`, code).Scan(&credits); err != nil {
		t.Fatalf("coupon not created: %v", err)
	}
	if credits != 5 {
		t.Fatalf("coupon credits=%d, want 5", credits)
	}

	// Idempotent replay (same action_id) → already_applied, still exactly one coupon row.
	rec = adminPost(t, router, path, map[string]any{
		"action_id": "d-coupon-create-1", "reason": "launch promo",
		"code": code, "description": "Launch", "credits": 5, "expires_in_days": 30,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("replay status %d", rec.Code)
	}
	var couponCount int
	_ = pool.QueryRow(ctx, `SELECT COUNT(*) FROM coupons WHERE code = $1`, code).Scan(&couponCount)
	if couponCount != 1 {
		t.Fatalf("coupon count=%d after replay, want 1", couponCount)
	}

	// A DIFFERENT action reusing the existing code → 409, and no orphan audit row.
	rec = adminPost(t, router, path, map[string]any{
		"action_id": "d-coupon-dup-2", "reason": "oops",
		"code": code, "description": "dup", "credits": 9, "expires_in_days": 30,
	})
	if rec.Code != http.StatusConflict {
		t.Fatalf("duplicate code status %d, want 409", rec.Code)
	}
	var orphan int
	_ = pool.QueryRow(ctx, `SELECT COUNT(*) FROM admin_audit_log WHERE action_id = 'd-coupon-dup-2'`).Scan(&orphan)
	if orphan != 0 {
		t.Fatalf("failed coupon create left %d orphan audit rows, want 0", orphan)
	}
}

// TestAdminAdjustCredits_RespectsReserved_DB covers the Codex D-v1 BLOCK: a
// revoke must not drop credits below reserved_credits while scans are
// mid-reservation, or the next reservation completion (credits-1) violates the
// credits >= 0 CHECK.
func TestAdminAdjustCredits_RespectsReserved_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()

	const org = "org_d_credits_reserved_test"
	const key = "mg_ent_d_credits_reserved_00000000000000000000"
	_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	if _, err := pool.Exec(ctx,
		`INSERT INTO licenses (key_hash, org_id, tier, expires_at, active, credits, reserved_credits)
		 VALUES ($1, $2, 'credits', now() + interval '30 days', true, 10, 5)`,
		license.HashKey(key), org,
	); err != nil {
		t.Fatalf("seed: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
	})

	router := adminMutationRouter(NewAdminHandler(pool, slog.New(slog.NewTextHandler(io.Discard, nil))))
	path := "/api/v1/admin/orgs/" + org + "/adjust-credits"

	// Revoke 100 — far more than the 5 available (credits 10 - reserved 5).
	rec := adminPost(t, router, path, map[string]any{"action_id": "d-credits-reserved-1", "reason": "clawback", "delta": -100})
	if rec.Code != http.StatusOK {
		t.Fatalf("revoke: %d %s", rec.Code, rec.Body.String())
	}

	var credits, reserved int
	_ = pool.QueryRow(ctx, `SELECT credits, reserved_credits FROM licenses WHERE org_id = $1`, org).Scan(&credits, &reserved)
	if credits < reserved {
		t.Fatalf("invariant broken: credits=%d < reserved_credits=%d", credits, reserved)
	}
	if credits != 5 {
		t.Fatalf("credits=%d, want 5 (floored at reserved_credits)", credits)
	}

	// The response reports the EFFECTIVE delta (only -5 applied, not -100).
	var resp struct {
		Credits        int `json:"credits"`
		EffectiveDelta int `json:"effective_delta"`
		RequestedDelta int `json:"requested_delta"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &resp)
	if resp.Credits != 5 || resp.EffectiveDelta != -5 || resp.RequestedDelta != -100 {
		t.Fatalf("response %+v, want credits=5 effective_delta=-5 requested_delta=-100", resp)
	}

	// The wallet can still complete a reservation without violating credits >= 0.
	if _, err := pool.Exec(ctx, `UPDATE licenses SET credits = credits - 1 WHERE org_id = $1`, org); err != nil {
		t.Fatalf("reservation completion broke the wallet check after admin revoke: %v", err)
	}

	// The audit row records the effective state.
	var after []byte
	_ = pool.QueryRow(ctx, `SELECT after_state FROM admin_audit_log WHERE action_id = 'd-credits-reserved-1'`).Scan(&after)
	var afterState struct {
		Credits        int `json:"credits"`
		EffectiveDelta int `json:"effective_delta"`
	}
	if err := json.Unmarshal(after, &afterState); err != nil {
		t.Fatalf("unmarshal after_state %s: %v", after, err)
	}
	if afterState.Credits != 5 || afterState.EffectiveDelta != -5 {
		t.Fatalf("audit after_state %s, want credits=5 effective_delta=-5", after)
	}
}
