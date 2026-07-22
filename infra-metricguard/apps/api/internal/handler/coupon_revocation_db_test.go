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

	"github.com/go-chi/chi/v5"
)

// Coupon revocation (BETA_PLAN v2 §2.3 G1). `coupons.active` and both read
// paths existed before this lane, but nothing ever set the column to false —
// a published promo code could be stopped only by waiting out its expiry.
//
// The decisive assertion here is the FALSIFICATION PAIR: the same coupon,
// the same org, must be REJECTED while disabled and ACCEPTED after
// re-enabling. A test that only checks the disabled leg would also pass if
// the coupon were broken for an unrelated reason (expired, capped, already
// redeemed), so the re-enable leg is what proves `active` is the cause.
//
// Skipped unless MG_TEST_DB_DSN points at a migrated database (needs
// 005_credits + 008_coupons + 032_admin_audit_log + orgs). Run:
// `make local-up` then
// `MG_TEST_DB_DSN=postgres://… go test ./internal/handler -run TestAdminSetCouponActive`.

// postCouponSetActive posts to the coupon revocation route with the founder header.
func postCouponSetActive(t *testing.T, router *chi.Mux, code, actionID, reason string, active bool) *httptest.ResponseRecorder {
	t.Helper()
	return adminPost(t, router, "/api/v1/admin/coupons/"+code+"/set-active",
		map[string]any{"action_id": actionID, "reason": reason, "active": active})
}

// redeemAs drives CouponsHandler.Redeem for one org, the way the dashboard does.
func redeemAs(t *testing.T, h *CouponsHandler, orgID, code string) *httptest.ResponseRecorder {
	t.Helper()
	body, _ := json.Marshal(map[string]string{"code": code})
	req := httptest.NewRequest(http.MethodPost, "/api/v1/coupons/redeem", bytes.NewReader(body))
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, orgID))
	rec := httptest.NewRecorder()
	h.Redeem(rec, req)
	return rec
}

func validateAs(t *testing.T, h *CouponsHandler, orgID, code string) map[string]any {
	t.Helper()
	body, _ := json.Marshal(map[string]string{"code": code})
	req := httptest.NewRequest(http.MethodPost, "/api/v1/coupons/validate", bytes.NewReader(body))
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, orgID))
	rec := httptest.NewRecorder()
	h.Validate(rec, req)
	out := map[string]any{}
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return out
}

func TestAdminSetCouponActive_FalsificationPair_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()

	const code = "G1_REVOKE_PROBE"
	const orgEarly = "org_g1_revoke_early"
	const orgLate = "org_g1_revoke_late"

	cleanup := func() {
		_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE action = 'coupon.set_active' AND after_state->>'code' = $1`, code)
		_, _ = pool.Exec(ctx, `DELETE FROM coupon_redemptions WHERE coupon_code = $1`, code)
		_, _ = pool.Exec(ctx, `DELETE FROM coupons WHERE code = $1`, code)
		for _, o := range []string{orgEarly, orgLate} {
			_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, o)
			_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, o)
		}
	}
	cleanup()
	t.Cleanup(cleanup)

	if _, err := pool.Exec(ctx,
		`INSERT INTO coupons (code, credits, expires_at, active)
		 VALUES ($1, 3, now() + interval '90 days', true)`, code,
	); err != nil {
		t.Fatalf("seed coupon: %v", err)
	}
	for _, o := range []string{orgEarly, orgLate} {
		if _, err := pool.Exec(ctx,
			`INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, o,
		); err != nil {
			t.Fatalf("seed org %s: %v", o, err)
		}
		if _, err := pool.Exec(ctx,
			`INSERT INTO licenses (key_hash, org_id, tier, expires_at, active, credits, reserved_credits)
			 VALUES (digest($1,'sha256'), $2, 'credits', now() + interval '30 days', true, 0, 0)`,
			"k_"+o, o,
		); err != nil {
			t.Fatalf("seed license %s: %v", o, err)
		}
	}

	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	adminH := NewAdminHandler(pool, log)
	couponsH := NewCouponsHandler(pool, log)
	router := adminMutationRouter(adminH)

	// Baseline: while active, a fresh org redeems successfully. This pins that
	// the coupon, the orgs and the wallets are all well-formed BEFORE the flip,
	// so a later rejection can only be attributed to `active`.
	if rec := redeemAs(t, couponsH, orgEarly, code); rec.Code != http.StatusOK {
		t.Fatalf("baseline redeem while active: status %d, body %s", rec.Code, rec.Body.String())
	}

	// --- Leg 1: disabled coupon REJECTS redemption ---
	const disableID = "g1-revoke-disable-0001"
	rec := postCouponSetActive(t, router, code, disableID, "beta abuse — pausing the public code", false)
	if rec.Code != http.StatusOK {
		t.Fatalf("disable: status %d, body %s", rec.Code, rec.Body.String())
	}
	var disableResp struct {
		Applied bool   `json:"applied"`
		Active  bool   `json:"active"`
		Changed bool   `json:"changed"`
		Code    string `json:"code"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &disableResp)
	if !disableResp.Applied || disableResp.Active || !disableResp.Changed || disableResp.Code != code {
		t.Fatalf("disable response = %+v, want applied+changed with active=false and code=%s", disableResp, code)
	}
	var dbActive bool
	if err := pool.QueryRow(ctx, `SELECT active FROM coupons WHERE code = $1`, code).Scan(&dbActive); err != nil {
		t.Fatalf("read active after disable: %v", err)
	}
	if dbActive {
		t.Fatal("coupons.active must be false after disable")
	}

	// A DIFFERENT org (never redeemed) is now refused — 410 coupon_inactive.
	rec = redeemAs(t, couponsH, orgLate, code)
	if rec.Code != http.StatusGone {
		t.Fatalf("redeem while disabled: status %d, want 410; body %s", rec.Code, rec.Body.String())
	}
	var refused map[string]string
	_ = json.Unmarshal(rec.Body.Bytes(), &refused)
	if refused["error"] != "coupon_inactive" {
		t.Fatalf("redeem while disabled: error = %q, want coupon_inactive", refused["error"])
	}
	// No redemption row was written for the refused org.
	var lateRows int
	_ = pool.QueryRow(ctx,
		`SELECT COUNT(*) FROM coupon_redemptions WHERE coupon_code = $1 AND org_id = $2`,
		code, orgLate).Scan(&lateRows)
	if lateRows != 0 {
		t.Fatalf("refused redemption wrote %d coupon_redemptions rows, want 0", lateRows)
	}
	// The pre-flight path agrees, so the dashboard form surfaces the same cause.
	if v := validateAs(t, couponsH, orgLate, code); v["valid"] != false || v["reason"] != "coupon_inactive" {
		t.Fatalf("validate while disabled = %+v, want valid=false reason=coupon_inactive", v)
	}

	// Audit trail: one row, with before/after showing the flip and the reason.
	var (
		auditCount int
		beforeJSON []byte
		afterJSON  []byte
		reason     string
		actor      string
	)
	if err := pool.QueryRow(ctx,
		`SELECT COUNT(*) FROM admin_audit_log WHERE action_id = $1`, disableID,
	).Scan(&auditCount); err != nil {
		t.Fatalf("count audit rows: %v", err)
	}
	if auditCount != 1 {
		t.Fatalf("audit rows for disable = %d, want 1", auditCount)
	}
	if err := pool.QueryRow(ctx,
		`SELECT before_state, after_state, reason, actor_user_id
		 FROM admin_audit_log WHERE action_id = $1`, disableID,
	).Scan(&beforeJSON, &afterJSON, &reason, &actor); err != nil {
		t.Fatalf("read audit row: %v", err)
	}
	var beforeState, afterState map[string]any
	_ = json.Unmarshal(beforeJSON, &beforeState)
	_ = json.Unmarshal(afterJSON, &afterState)
	if beforeState["active"] != true || afterState["active"] != false {
		t.Fatalf("audit before/after = %v / %v, want active true → false", beforeState, afterState)
	}
	if afterState["code"] != code {
		t.Fatalf("audit after_state code = %v, want %s", afterState["code"], code)
	}
	if reason != "beta abuse — pausing the public code" {
		t.Fatalf("audit reason = %q", reason)
	}
	if actor != "user_founder_test" {
		t.Fatalf("audit actor = %q, want the X-Admin-User-ID header value", actor)
	}

	// Replaying the SAME action_id is an idempotent no-op.
	rec = postCouponSetActive(t, router, code, disableID, "beta abuse — pausing the public code", false)
	var replay struct {
		Applied        bool `json:"applied"`
		AlreadyApplied bool `json:"already_applied"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &replay)
	if rec.Code != http.StatusOK || replay.Applied || !replay.AlreadyApplied {
		t.Fatalf("replay = status %d %+v, want 200 already_applied", rec.Code, replay)
	}
	_ = pool.QueryRow(ctx, `SELECT COUNT(*) FROM admin_audit_log WHERE action_id = $1`, disableID).Scan(&auditCount)
	if auditCount != 1 {
		t.Fatalf("audit rows after replay = %d, want 1", auditCount)
	}

	// --- Leg 2: re-enabled coupon ACCEPTS redemption ---
	// Same coupon, same org that was just refused. Only `active` changed.
	rec = postCouponSetActive(t, router, code, "g1-revoke-enable-0001", "abuse resolved — reopening", true)
	if rec.Code != http.StatusOK {
		t.Fatalf("re-enable: status %d, body %s", rec.Code, rec.Body.String())
	}
	if err := pool.QueryRow(ctx, `SELECT active FROM coupons WHERE code = $1`, code).Scan(&dbActive); err != nil {
		t.Fatalf("read active after re-enable: %v", err)
	}
	if !dbActive {
		t.Fatal("coupons.active must be true after re-enable")
	}
	rec = redeemAs(t, couponsH, orgLate, code)
	if rec.Code != http.StatusOK {
		t.Fatalf("redeem after re-enable: status %d, want 200; body %s", rec.Code, rec.Body.String())
	}
	var granted struct {
		CreditsGranted int `json:"credits_granted"`
		Balance        int `json:"balance"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &granted)
	if granted.CreditsGranted != 3 || granted.Balance != 3 {
		t.Fatalf("re-enabled redemption granted %+v, want 3 credits and balance 3", granted)
	}
}

// A no-op flip (already in the requested state) still records the intent, but
// reports changed=false so an operator can tell an effective revocation from a
// double-click on an already-disabled code.
func TestAdminSetCouponActive_NoOpFlipRecordsIntent_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()

	const code = "G1_NOOP_PROBE"
	cleanup := func() {
		_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE action_id LIKE 'g1-noop-%'`)
		_, _ = pool.Exec(ctx, `DELETE FROM coupons WHERE code = $1`, code)
	}
	cleanup()
	t.Cleanup(cleanup)

	if _, err := pool.Exec(ctx,
		`INSERT INTO coupons (code, credits, expires_at, active)
		 VALUES ($1, 3, now() + interval '30 days', false)`, code,
	); err != nil {
		t.Fatalf("seed coupon: %v", err)
	}

	h := NewAdminHandler(pool, slog.New(slog.NewTextHandler(io.Discard, nil)))
	router := adminMutationRouter(h)

	rec := postCouponSetActive(t, router, code, "g1-noop-0001", "confirming the code is off", false)
	if rec.Code != http.StatusOK {
		t.Fatalf("no-op flip: status %d, body %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Applied bool `json:"applied"`
		Changed bool `json:"changed"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &resp)
	if !resp.Applied || resp.Changed {
		t.Fatalf("no-op flip = %+v, want applied=true changed=false", resp)
	}
	var n int
	_ = pool.QueryRow(ctx, `SELECT COUNT(*) FROM admin_audit_log WHERE action_id = 'g1-noop-0001'`).Scan(&n)
	if n != 1 {
		t.Fatalf("audit rows for no-op flip = %d, want 1 (intent is recorded)", n)
	}
}

// The revocation lever must reach a coupon whose stored code differs in case
// from what the operator types: CreateCoupon stores the code as supplied while
// Redeem/Validate upper-case their input, so an exact-match-only route would
// 404 on a lower-case code exactly when the lever is needed.
func TestAdminSetCouponActive_CaseInsensitiveLookup_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()

	const stored = "g1_mixed_case_probe"
	cleanup := func() {
		_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE action_id LIKE 'g1-case-%'`)
		_, _ = pool.Exec(ctx, `DELETE FROM coupons WHERE code = $1`, stored)
	}
	cleanup()
	t.Cleanup(cleanup)

	if _, err := pool.Exec(ctx,
		`INSERT INTO coupons (code, credits, expires_at, active)
		 VALUES ($1, 3, now() + interval '30 days', true)`, stored,
	); err != nil {
		t.Fatalf("seed coupon: %v", err)
	}

	h := NewAdminHandler(pool, slog.New(slog.NewTextHandler(io.Discard, nil)))
	router := adminMutationRouter(h)

	rec := postCouponSetActive(t, router, "G1_MIXED_CASE_PROBE", "g1-case-0001", "revoke by upper-cased code", false)
	if rec.Code != http.StatusOK {
		t.Fatalf("upper-cased revoke: status %d, body %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Code   string `json:"code"`
		Active bool   `json:"active"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &resp)
	if resp.Code != stored {
		t.Fatalf("response code = %q, want the STORED code %q", resp.Code, stored)
	}
	var active bool
	_ = pool.QueryRow(ctx, `SELECT active FROM coupons WHERE code = $1`, stored).Scan(&active)
	if active {
		t.Fatal("coupons.active must be false after a case-insensitive revoke")
	}

	// An unknown code is a 404, not a silent success.
	rec = postCouponSetActive(t, router, "G1_NO_SUCH_CODE", "g1-case-0002", "probe", false)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("unknown code: status %d, want 404", rec.Code)
	}
}
