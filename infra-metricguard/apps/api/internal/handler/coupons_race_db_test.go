package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
)

// TestCouponRedeem_GlobalCap_ConcurrentRedemption_OnlyOneSucceeds is the
// regression test for the rank=7 FOR UPDATE row lock on the coupons SELECT.
// Without that lock, N goroutines racing on a coupon with max_redemptions=K
// can all observe `used < K` before any INSERT lands, then all succeed and
// over-redeem — direct revenue loss. Each goroutine uses a distinct org so the
// UNIQUE(coupon_code, org_id) constraint on coupon_redemptions does NOT
// defeat the race; the FOR UPDATE row lock on the coupons row is the only
// thing serializing the COUNT+INSERT pair.
//
// Skipped unless MG_TEST_DB_DSN points at a migrated PostgreSQL (008_coupons
// + 005_credits + orgs). Run:
// `make local-up` then
// `MG_TEST_DB_DSN=postgres://… go test ./internal/handler -run TestCouponRedeem_GlobalCap_ConcurrentRedemption_OnlyOneSucceeds`.
//
// Audit batch rank=36 (R934-followup infra-metricguard audit, MEDIUM).
func TestCouponRedeem_GlobalCap_ConcurrentRedemption_OnlyOneSucceeds(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()

	const code = "RACEPROBE_CAP_ONE"
	const n = 20
	orgs := make([]string, n)
	for i := 0; i < n; i++ {
		orgs[i] = fmt.Sprintf("org_coupon_race_%02d", i)
	}

	cleanup := func() {
		_, _ = pool.Exec(ctx, `DELETE FROM coupon_redemptions WHERE coupon_code = $1`, code)
		_, _ = pool.Exec(ctx, `DELETE FROM coupons WHERE code = $1`, code)
		for _, o := range orgs {
			_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, o)
			_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, o)
		}
	}
	cleanup()
	t.Cleanup(cleanup)

	if _, err := pool.Exec(ctx,
		`INSERT INTO coupons (code, credits, expires_at, active, max_redemptions)
		 VALUES ($1, 5, now()+interval '30 days', true, 1)`, code,
	); err != nil {
		t.Fatalf("seed coupon: %v", err)
	}

	// Each org needs an active license so the wallet UPDATE in Redeem succeeds
	// for the one winner. Losers fail at the cap check before reaching the
	// UPDATE, so their licenses are irrelevant — but seeding all simplifies the
	// invariant.
	for _, o := range orgs {
		if _, err := pool.Exec(ctx,
			`INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, o,
		); err != nil {
			t.Fatalf("seed org %s: %v", o, err)
		}
		if _, err := pool.Exec(ctx,
			`INSERT INTO licenses (key_hash, org_id, tier, expires_at, active, credits, reserved_credits)
			 VALUES (digest($1,'sha256'), $2, 'credits', now()+interval '30 days', true, 0, 0)`,
			"k_"+o, o,
		); err != nil {
			t.Fatalf("seed license %s: %v", o, err)
		}
	}

	h := NewCouponsHandler(pool, slog.New(slog.NewTextHandler(io.Discard, nil)))

	var wg sync.WaitGroup
	codes := make([]int, n)
	start := make(chan struct{})
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start // release all goroutines at once to maximize contention
			body, _ := json.Marshal(map[string]string{"code": code})
			req := httptest.NewRequest(http.MethodPost, "/api/v1/coupons/redeem", bytes.NewReader(body))
			rctx := context.WithValue(req.Context(), orgIDKey, orgs[i])
			req = req.WithContext(rctx)
			rec := httptest.NewRecorder()
			h.Redeem(rec, req)
			codes[i] = rec.Code
		}(i)
	}
	close(start)
	wg.Wait()

	okCount := 0
	for _, c := range codes {
		if c == http.StatusOK {
			okCount++
		}
	}
	if okCount != 1 {
		t.Fatalf("exactly one concurrent redemption must succeed, got %d (codes=%v)", okCount, codes)
	}

	var rowCount int
	if err := pool.QueryRow(ctx,
		`SELECT COUNT(*) FROM coupon_redemptions WHERE coupon_code = $1`, code,
	).Scan(&rowCount); err != nil {
		t.Fatalf("count redemptions: %v", err)
	}
	if rowCount != 1 {
		t.Fatalf("coupon_redemptions count = %d, want 1 (FOR UPDATE must serialize concurrent capped redemptions)", rowCount)
	}
}
