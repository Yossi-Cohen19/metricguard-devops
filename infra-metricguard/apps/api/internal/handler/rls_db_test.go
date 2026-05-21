package handler

import (
	"context"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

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
