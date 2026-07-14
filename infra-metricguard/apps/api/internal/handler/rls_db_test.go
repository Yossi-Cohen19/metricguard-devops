package handler

import (
	"context"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

func TestRLSMigrationCoversOrgScopedTables(t *testing.T) {
	orgTables, err := orgScopedTablesFromMigrations()
	if err != nil {
		t.Fatalf("discover org-scoped tables: %v", err)
	}
	if len(orgTables) == 0 {
		t.Fatal("no org-scoped tables discovered from migrations")
	}

	up, err := os.ReadFile("../../migrations/037_rls.sql")
	if err != nil {
		t.Fatalf("read 037_rls.sql: %v", err)
	}
	down, err := os.ReadFile("../../migrations/down/037_rls_down.sql")
	if err != nil {
		t.Fatalf("read 037_rls_down.sql: %v", err)
	}
	smoke, err := os.ReadFile("../../../../scripts/smoke/rls_staging_smoke.sh")
	if err != nil {
		t.Fatalf("read rls_staging_smoke.sh: %v", err)
	}

	upText := string(up)
	downText := string(down)
	smokeText := string(smoke)
	for _, table := range orgTables {
		if table == "sarif_upload_idempotency" {
			up40, err := os.ReadFile("../../migrations/040_sarif_upload_idempotency.sql")
			if err != nil {
				t.Fatalf("read 040_sarif_upload_idempotency.sql: %v", err)
			}
			up40Text := string(up40)
			if !strings.Contains(up40Text, "ALTER TABLE sarif_upload_idempotency ENABLE ROW LEVEL SECURITY") ||
				!strings.Contains(up40Text, "ALTER TABLE sarif_upload_idempotency FORCE ROW LEVEL SECURITY") ||
				!strings.Contains(up40Text, "CREATE POLICY sarif_upload_idempotency_org_isolation") {
				t.Fatal("040_sarif_upload_idempotency.sql must enable and force RLS with the org policy")
			}
			down40, err := os.ReadFile("../../migrations/down/040_sarif_upload_idempotency_down.sql")
			if err != nil {
				t.Fatalf("read 040_sarif_upload_idempotency_down.sql: %v", err)
			}
			if !strings.Contains(string(down40), "DROP TABLE IF EXISTS sarif_upload_idempotency") {
				t.Fatal("040 down migration must remove the idempotency ledger")
			}
			if !regexp.MustCompile(`\b` + regexp.QuoteMeta(table) + `\b`).MatchString(smokeText) {
				t.Fatalf("rls_staging_smoke.sh must include %s in TENANT_TABLES", table)
			}
			continue
		}
		if table == "org_settings" {
			up39, err := os.ReadFile("../../migrations/039_org_settings.sql")
			if err != nil {
				t.Fatalf("read 039_org_settings.sql: %v", err)
			}
			down39, err := os.ReadFile("../../migrations/down/039_org_settings_down.sql")
			if err != nil {
				t.Fatalf("read 039_org_settings_down.sql: %v", err)
			}
			up39Text := string(up39)
			down39Text := string(down39)
			if !strings.Contains(up39Text, "ALTER TABLE org_settings FORCE ROW LEVEL SECURITY") ||
				!strings.Contains(up39Text, "CREATE POLICY org_settings_org_isolation ON org_settings") {
				t.Fatal("039_org_settings.sql must force RLS and create org_settings_org_isolation")
			}
			if !strings.Contains(down39Text, "DROP POLICY IF EXISTS org_settings_org_isolation ON org_settings") ||
				!strings.Contains(down39Text, "ALTER TABLE IF EXISTS org_settings NO FORCE ROW LEVEL SECURITY") ||
				!strings.Contains(down39Text, "ALTER TABLE IF EXISTS org_settings DISABLE ROW LEVEL SECURITY") {
				t.Fatal("039_org_settings_down.sql must explicitly roll back org_settings RLS flags")
			}
			if !regexp.MustCompile(`\b` + regexp.QuoteMeta(table) + `\b`).MatchString(smokeText) {
				t.Fatalf("rls_staging_smoke.sh must include %s in TENANT_TABLES", table)
			}
			continue
		}
		if table == "orgs" {
			if !strings.Contains(upText, "ALTER TABLE orgs FORCE ROW LEVEL SECURITY") ||
				!strings.Contains(upText, "CREATE POLICY orgs_self_isolation ON orgs") {
				t.Fatal("037_rls.sql must force RLS and create orgs_self_isolation on orgs")
			}
		} else if !strings.Contains(upText, "'"+table+"'") {
			t.Fatalf("037_rls.sql must include %s in the org-scoped RLS table list", table)
		}
		if table == "orgs" {
			if !strings.Contains(downText, "DROP POLICY IF EXISTS orgs_self_isolation ON orgs") ||
				!strings.Contains(downText, "ALTER TABLE orgs NO FORCE ROW LEVEL SECURITY") ||
				!strings.Contains(downText, "ALTER TABLE orgs DISABLE ROW LEVEL SECURITY") {
				t.Fatal("037_rls_down.sql must explicitly roll back orgs_self_isolation and orgs RLS flags")
			}
		} else if !strings.Contains(downText, "'"+table+"'") {
			t.Fatalf("037_rls_down.sql must include %s in the rollback table list", table)
		}
		if !regexp.MustCompile(`\b` + regexp.QuoteMeta(table) + `\b`).MatchString(smokeText) {
			t.Fatalf("rls_staging_smoke.sh must include %s in TENANT_TABLES", table)
		}
	}
}

func TestRLSDownReversesRoleGrantsAndDefaultPrivileges(t *testing.T) {
	down, err := os.ReadFile("../../migrations/down/037_rls_down.sql")
	if err != nil {
		t.Fatalf("read 037_rls_down.sql: %v", err)
	}
	downText := string(down)
	for _, want := range []string{
		"ALTER DEFAULT PRIVILEGES IN SCHEMA public",
		"REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM metricguard_app",
		"REVOKE USAGE, SELECT ON SEQUENCES FROM metricguard_app",
		"REVOKE SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public FROM metricguard_app",
		"REVOKE USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public FROM metricguard_app",
		"REVOKE USAGE ON SCHEMA public FROM metricguard_app",
		"relowner = 'metricguard_app'::regrole",
		"DROP ROLE IF EXISTS metricguard_app",
	} {
		if !strings.Contains(downText, want) {
			t.Fatalf("037_rls_down.sql must reverse role/default privilege fragment %q", want)
		}
	}
}

func TestUploadIdempotencyLeaseContractStaysAligned(t *testing.T) {
	for path, wants := range map[string][]string{
		"../../migrations/040_sarif_upload_idempotency.sql": {"INTERVAL '30 seconds'"},
		"sarif.go": {"lease_expires_at = NOW() + INTERVAL '30 seconds'"},
		"../middleware/tier.go": {
			"uploadIdempotencyLease             = 30 * time.Second",
			"uploadIdempotencyHeartbeatInterval = 10 * time.Second",
			"uploadIdempotencyWait              = 65 * time.Second",
		},
	} {
		body, err := os.ReadFile(path)
		if err != nil {
			t.Fatalf("read %s: %v", path, err)
		}
		for _, want := range wants {
			if !strings.Contains(string(body), want) {
				t.Fatalf("%s must contain upload timing contract %q", path, want)
			}
		}
	}
}

func orgScopedTablesFromMigrations() ([]string, error) {
	paths, err := filepath.Glob("../../migrations/[0-9]*.sql")
	if err != nil {
		return nil, err
	}
	tableRe := regexp.MustCompile(`(?is)CREATE TABLE IF NOT EXISTS\s+([a-z_]+)\s*\((.*?)\);`)
	seen := map[string]struct{}{}
	for _, path := range paths {
		b, err := os.ReadFile(path)
		if err != nil {
			return nil, err
		}
		for _, match := range tableRe.FindAllStringSubmatch(string(b), -1) {
			table, body := match[1], match[2]
			if strings.Contains(body, "org_id") {
				seen[table] = struct{}{}
			}
		}
	}
	out := make([]string, 0, len(seen))
	for table := range seen {
		out = append(out, table)
	}
	sort.Strings(out)
	return out, nil
}

// TestRLS_OrgScopedDB validates B-2 row-level security end-to-end through the Go
// OrgScopedDB layer against a live Postgres with migration 037 applied.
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
