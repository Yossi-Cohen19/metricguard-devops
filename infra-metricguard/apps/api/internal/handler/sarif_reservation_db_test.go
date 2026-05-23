package handler

import (
	"context"
	"io"
	"log/slog"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Gate 0 #4 (post-R923 INFRA-001) — completion / release / refund DB semantics.
// Codex Gate B asked for coverage of the deduction semantics themselves, not
// only middleware context injection. Skipped unless MG_TEST_DB_DSN points at a
// migrated PostgreSQL (005_credits + orgs). Run:
//   MG_TEST_DB_DSN=postgres://…/metricguard go test ./internal/handler -run TestSarifReservation -v

func newSarifResvHandler(pool *pgxpool.Pool) *SARIFHandler {
	// completeReservation/releaseReservation/refundReservation only use db+log.
	return &SARIFHandler{db: pool, log: slog.New(slog.NewTextHandler(io.Discard, nil))}
}

func seedResvWallet(t *testing.T, pool *pgxpool.Pool, org string, credits, reserved int) {
	t.Helper()
	ctx := context.Background()
	_, _ = pool.Exec(ctx, `DELETE FROM scan_reservations WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	if _, err := pool.Exec(ctx,
		`INSERT INTO licenses (key_hash, org_id, tier, expires_at, active, credits, reserved_credits)
		 VALUES (digest($1,'sha256'), $2, 'credits', now()+interval '30 days', true, $3, $4)`,
		"k_"+org, org, credits, reserved,
	); err != nil {
		t.Fatalf("seed license %s: %v", org, err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM scan_reservations WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, org)
	})
}

func newResvRow(t *testing.T, pool *pgxpool.Pool, org, status string) string {
	t.Helper()
	var id string
	if err := pool.QueryRow(context.Background(),
		`INSERT INTO scan_reservations (org_id, status) VALUES ($1, $2) RETURNING id`,
		org, status,
	).Scan(&id); err != nil {
		t.Fatalf("insert reservation: %v", err)
	}
	return id
}

func walletOf(t *testing.T, pool *pgxpool.Pool, org string) (credits, reserved int) {
	t.Helper()
	if err := pool.QueryRow(context.Background(),
		`SELECT credits, reserved_credits FROM licenses WHERE org_id = $1`, org,
	).Scan(&credits, &reserved); err != nil {
		t.Fatalf("read wallet: %v", err)
	}
	return
}

func resvStatusOf(t *testing.T, pool *pgxpool.Pool, id string) string {
	t.Helper()
	var s string
	if err := pool.QueryRow(context.Background(),
		`SELECT status FROM scan_reservations WHERE id = $1`, id).Scan(&s); err != nil {
		t.Fatalf("read reservation status: %v", err)
	}
	return s
}

func TestSarifReservation_CompleteDeductsOnceAndIsIdempotent(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := newSarifResvHandler(pool)
	const org = "org_sarif_complete"
	seedResvWallet(t, pool, org, 3, 1)
	resID := newResvRow(t, pool, org, "pending")

	if !h.completeReservation(resID, org) {
		t.Fatal("first completion must claim the pending reservation")
	}
	if c, r := walletOf(t, pool, org); c != 2 || r != 0 {
		t.Fatalf("after completion wallet=%d/%d, want 2/0", c, r)
	}
	if s := resvStatusOf(t, pool, resID); s != "completed" {
		t.Fatalf("status=%q, want completed", s)
	}
	// Second completion must be a no-op — no double deduction.
	if h.completeReservation(resID, org) {
		t.Fatal("second completion must return false (already completed)")
	}
	if c, _ := walletOf(t, pool, org); c != 2 {
		t.Fatalf("credits after double completion = %d, want 2 (no double deduct)", c)
	}
}

func TestSarifReservation_CompleteCrossOrgRejected(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := newSarifResvHandler(pool)
	const victim = "org_sarif_victim"
	const attacker = "org_sarif_attacker"
	seedResvWallet(t, pool, victim, 3, 1)
	seedResvWallet(t, pool, attacker, 5, 0)
	resID := newResvRow(t, pool, victim, "pending")

	if h.completeReservation(resID, attacker) {
		t.Fatal("completing another org's reservation must return false")
	}
	if c, r := walletOf(t, pool, attacker); c != 5 || r != 0 {
		t.Fatalf("attacker wallet changed: %d/%d, want 5/0", c, r)
	}
	if c, r := walletOf(t, pool, victim); c != 3 || r != 1 {
		t.Fatalf("victim wallet changed: %d/%d, want 3/1", c, r)
	}
	if s := resvStatusOf(t, pool, resID); s != "pending" {
		t.Fatalf("victim reservation status=%q, want pending", s)
	}
}

func TestSarifReservation_RefundReversesGateBilling(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := newSarifResvHandler(pool)
	const org = "org_sarif_refund"
	// Simulate the gate having already billed: reservation completed, credit spent.
	seedResvWallet(t, pool, org, 0, 0)
	resID := newResvRow(t, pool, org, "completed")

	h.refundReservation(resID, org)
	if c, _ := walletOf(t, pool, org); c != 1 {
		t.Fatalf("after refund credits=%d, want 1", c)
	}
	if s := resvStatusOf(t, pool, resID); s != "expired" {
		t.Fatalf("after refund status=%q, want expired", s)
	}
	// Idempotent — a second refund must not re-credit.
	h.refundReservation(resID, org)
	if c, _ := walletOf(t, pool, org); c != 1 {
		t.Fatalf("after double refund credits=%d, want 1 (idempotent)", c)
	}
}

func TestSarifReservation_ReleaseFreesHoldNotCredits(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := newSarifResvHandler(pool)
	const org = "org_sarif_release"
	seedResvWallet(t, pool, org, 2, 1)
	resID := newResvRow(t, pool, org, "pending")

	h.releaseReservation(resID, org)
	if c, r := walletOf(t, pool, org); c != 2 || r != 0 {
		t.Fatalf("after release wallet=%d/%d, want 2/0 (credits untouched, hold freed)", c, r)
	}
	if s := resvStatusOf(t, pool, resID); s != "expired" {
		t.Fatalf("after release status=%q, want expired", s)
	}
}
