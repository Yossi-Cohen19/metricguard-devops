package handler

import (
	"context"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

func TestRLSMigrationIncludesPolicyBodies(t *testing.T) {
	up, err := os.ReadFile("../../migrations/pending/020d_rls.sql")
	if err != nil {
		t.Fatalf("read 020d_rls.sql: %v", err)
	}
	if !strings.Contains(string(up), "'policy_bodies'") {
		t.Fatal("020d_rls.sql must include policy_bodies in the org-scoped RLS table list")
	}

	down, err := os.ReadFile("../../migrations/pending/020d_rls_down.sql")
	if err != nil {
		t.Fatalf("read 020d_rls_down.sql: %v", err)
	}
	if !strings.Contains(string(down), "'policy_bodies'") {
		t.Fatal("020d_rls_down.sql must include policy_bodies in the rollback table list")
	}
}

// TestRLS_OrgScopedDB validates B-2 row-level security end-to-end through the Go
// OrgScopedDB layer against a live Postgres with migration pending/020d applied.
//
// Requires:
//   - MG_TEST_DB_DSN     : master/superuser (BYPASSRLS) DSN, to seed + clean up.
//   - MG_TEST_DB_APP_DSN : the non-BYPASSRLS metricguard_app DSN (RLS enforces).
//
// Skips if either is unset.
func TestRLS_OrgScopedDB(t *testing.T) {
	masterDSN := os.Getenv("MG_TEST_DB_DSN")
	appDSN := os.Getenv("MG_TEST_DB_APP_DSN")
	if masterDSN == "" || appDSN == "" {
		t.Skip("MG_TEST_DB_DSN / MG_TEST_DB_APP_DSN not set — skipping RLS DB test")
	}
	ctx := context.Background()

	master, err := pgxpool.New(ctx, masterDSN)
	if err != nil {
		t.Skipf("master pool: %v", err)
	}
	defer master.Close()
	app, err := pgxpool.New(ctx, appDSN)
	if err != nil {
		t.Skipf("app pool: %v", err)
	}
	defer app.Close()

	// Seed two orgs as the bypass master (RLS does not constrain it).
	for _, org := range []string{"org_rlsA", "org_rlsB"} {
		_, _ = master.Exec(ctx, `DELETE FROM licenses WHERE org_id=$1`, org)
		_, _ = master.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
		if _, err := master.Exec(ctx,
			`INSERT INTO licenses (key_hash, org_id, tier, expires_at, active)
			 VALUES (digest($1,'sha256'), $2, 'enterprise', now()+interval '30 days', true)`,
			"k_"+org, org,
		); err != nil {
			t.Fatalf("seed %s: %v", org, err)
		}
	}
	defer func() {
		master.Exec(ctx, `DELETE FROM licenses WHERE org_id IN ('org_rlsA','org_rlsB')`)
		master.Exec(ctx, `DELETE FROM orgs WHERE org_id IN ('org_rlsA','org_rlsB')`)
	}()

	scoped := &OrgScopedDB{app: app}

	// 1) No org in context -> fail closed (never an unscoped read).
	var n int
	if err := scoped.QueryRow(ctx, `SELECT count(*) FROM licenses`).Scan(&n); err == nil {
		t.Fatalf("expected errNoOrgContext for an org-less scoped query, got count=%d", n)
	}

	// 2) org_rlsA context -> sees only org_rlsA.
	ctxA := context.WithValue(ctx, orgIDKey, "org_rlsA")
	var orgs []string
	rows, err := scoped.Query(ctxA, `SELECT org_id FROM licenses ORDER BY org_id`)
	if err != nil {
		t.Fatalf("scoped query (org_rlsA): %v", err)
	}
	for rows.Next() {
		var o string
		if err := rows.Scan(&o); err != nil {
			t.Fatalf("scan: %v", err)
		}
		orgs = append(orgs, o)
	}
	rows.Close()
	if len(orgs) != 1 || orgs[0] != "org_rlsA" {
		t.Fatalf("RLS leak: org_rlsA context saw %v (want [org_rlsA])", orgs)
	}

	// 3) org_rlsB context cannot see org_rlsA's row (cross-tenant isolation).
	ctxB := context.WithValue(ctx, orgIDKey, "org_rlsB")
	var leaked int
	if err := scoped.QueryRow(ctxB, `SELECT count(*) FROM licenses WHERE org_id='org_rlsA'`).Scan(&leaked); err != nil {
		t.Fatalf("scoped query (org_rlsB): %v", err)
	}
	if leaked != 0 {
		t.Fatalf("RLS cross-tenant leak: org_rlsB saw %d of org_rlsA's rows", leaked)
	}

	// 4) Exec is scoped too: org_rlsB cannot UPDATE org_rlsA's row.
	tag, err := scoped.Exec(ctxB, `UPDATE licenses SET tier='credits' WHERE org_id='org_rlsA'`)
	if err != nil {
		t.Fatalf("scoped exec (org_rlsB): %v", err)
	}
	if tag.RowsAffected() != 0 {
		t.Fatalf("RLS write leak: org_rlsB updated %d of org_rlsA's rows", tag.RowsAffected())
	}
}

// TestRLS_CouponCapRequiresBypass documents why couponsH must stay on the master
// (bypass) pool, not the RLS-scoped pool (Codex Gate-B finding): the coupon
// max_redemptions cap is a GLOBAL cross-org COUNT over coupon_redemptions. Under
// the per-org RLS role it only sees the current org's redemptions and
// undercounts the cap. This test proves the divergence so a future change that
// re-scopes coupons fails loudly.
func TestRLS_CouponCapRequiresBypass(t *testing.T) {
	masterDSN := os.Getenv("MG_TEST_DB_DSN")
	appDSN := os.Getenv("MG_TEST_DB_APP_DSN")
	if masterDSN == "" || appDSN == "" {
		t.Skip("MG_TEST_DB_DSN / MG_TEST_DB_APP_DSN not set — skipping coupon-cap RLS test")
	}
	ctx := context.Background()
	master, err := pgxpool.New(ctx, masterDSN)
	if err != nil {
		t.Skipf("master pool: %v", err)
	}
	defer master.Close()
	app, err := pgxpool.New(ctx, appDSN)
	if err != nil {
		t.Skipf("app pool: %v", err)
	}
	defer app.Close()

	const code = "TESTCAP_RLS"
	cleanup := func() {
		master.Exec(ctx, `DELETE FROM coupon_redemptions WHERE coupon_code=$1`, code)
		master.Exec(ctx, `DELETE FROM coupons WHERE code=$1`, code)
		master.Exec(ctx, `DELETE FROM orgs WHERE org_id IN ('org_capA','org_capB')`)
	}
	cleanup()
	defer cleanup()

	if _, err := master.Exec(ctx,
		`INSERT INTO coupons (code, credits, expires_at, active, max_redemptions)
		 VALUES ($1, 5, now()+interval '30 days', true, 2)`, code); err != nil {
		t.Fatalf("seed coupon: %v", err)
	}
	for _, org := range []string{"org_capA", "org_capB"} {
		master.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
		if _, err := master.Exec(ctx,
			`INSERT INTO coupon_redemptions (coupon_code, org_id, credits_granted) VALUES ($1,$2,5)`,
			code, org); err != nil {
			t.Fatalf("seed redemption %s: %v", org, err)
		}
	}

	// Bypass (master) pool sees the true global count = 2 (cap enforced).
	var masterCount int
	if err := master.QueryRow(ctx,
		`SELECT COUNT(*) FROM coupon_redemptions WHERE coupon_code=$1`, code).Scan(&masterCount); err != nil {
		t.Fatalf("master count: %v", err)
	}
	if masterCount != 2 {
		t.Fatalf("master (bypass) global count = %d, want 2", masterCount)
	}

	// Scoped app role with app.org_id=org_capA sees only 1 — proving the cap
	// would be undercounted if couponsH were scoped.
	scoped := &OrgScopedDB{app: app}
	ctxA := context.WithValue(ctx, orgIDKey, "org_capA")
	var scopedCount int
	if err := scoped.QueryRow(ctxA,
		`SELECT COUNT(*) FROM coupon_redemptions WHERE coupon_code=$1`, code).Scan(&scopedCount); err != nil {
		t.Fatalf("scoped count: %v", err)
	}
	if scopedCount == masterCount {
		t.Fatalf("expected the scoped role to undercount the global cap (got %d == master %d); "+
			"couponsH must use the master/bypass pool", scopedCount, masterCount)
	}
}
