package main

// DB-backed regression test for the migration-044 schema branch inside
// collect() (main.go collect(), around the JTIColumnPresent probe / rowQuery
// switch). Before that branch existed, collect()'s predecessor unconditionally
// selected licenses.jwt_jti and died with "column jwt_jti does not exist"
// against a pre-044 database — precisely the state this preflight exists to
// protect, since it is meant to run BEFORE the deploy that carries migration
// 044. The bug was found only by running the tool against production by hand.
// This file pins both schema shapes so the branch cannot regress silently.
//
// Requires a real Postgres via MG_TEST_DB_DSN (see
// cmd/server/backfill_db_test.go, whose harness this is ported from).

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/metricguard/api/internal/handler"
	"github.com/metricguard/api/internal/license"
)

// storedTokenForOrg is storedToken (main_test.go) generalized to an arbitrary
// org: storedToken hardcodes the package-level testOrg constant as the JWT
// subject, which only works when the DB row's org_id is also testOrg.
// licenses.org_id is UNIQUE (migration 011_unique_org_id.sql), so a test that
// seeds more than one licenses row needs more than one org_id — this signs a
// token whose subject actually matches the org_id the row will be inserted
// under, instead of producing a row whose stored ciphertext can never verify.
func storedTokenForOrg(t *testing.T, s *license.Signer, org string) (string, string) {
	t.Helper()
	tok, _, err := s.SignLicenseJWT(org, license.TierEnterprise, 30*24*time.Hour)
	if err != nil {
		t.Fatalf("SignLicenseJWT: %v", err)
	}
	claims, err := s.VerifyStoredLicenseJWT(tok, org)
	if err != nil {
		t.Fatalf("VerifyStoredLicenseJWT: %v", err)
	}
	return tok, claims.JTI
}

// applyMigrationsForTest applies every migrations/*.sql file, in sorted
// filename order, to a freshly created ephemeral database.
//
// Ported (minimally) from cmd/server/main.go:743 runMigrations. This package
// is also `package main`, in a sibling directory (cmd/dek-preflight vs
// cmd/server) — Go does not allow importing one package-main directory from
// another, so the logic is copied rather than shared. Two things the original
// does are deliberately dropped here:
//   - the schema_migrations bookkeeping table (and baseline detection): an
//     ephemeral test DB is migrated exactly once and then dropped, so
//     idempotent re-application is never exercised;
//   - the `-- metricguard:no-transaction` / `_nontx.sql` CONCURRENTLY
//     carve-out: verified via grep that no current migrations/*.sql file uses
//     CREATE INDEX CONCURRENTLY, so every file is safe to run inside a normal
//     per-file transaction.
//
// If a future migration needs either, this helper must be updated to match
// runMigrations again.
func applyMigrationsForTest(ctx context.Context, pool *pgxpool.Pool, migDir string) error {
	files, err := filepath.Glob(filepath.Join(migDir, "*.sql"))
	if err != nil {
		return fmt.Errorf("listing migration files: %w", err)
	}
	sort.Strings(files)
	for _, f := range files {
		sqlBytes, err := os.ReadFile(f)
		if err != nil {
			return fmt.Errorf("reading %s: %w", f, err)
		}
		tx, err := pool.Begin(ctx)
		if err != nil {
			return fmt.Errorf("begin tx for %s: %w", filepath.Base(f), err)
		}
		if _, err := tx.Exec(ctx, string(sqlBytes)); err != nil {
			tx.Rollback(ctx)
			return fmt.Errorf("executing %s: %w", filepath.Base(f), err)
		}
		if err := tx.Commit(ctx); err != nil {
			return fmt.Errorf("commit %s: %w", filepath.Base(f), err)
		}
	}
	return nil
}

// ephemeralDekPreflightDB creates a throwaway database off MG_TEST_DB_DSN and
// applies migrations/*.sql into it, optionally skipping named files — skipping
// "044_license_jwt_identity.sql" is what produces the pre-044 fixture.
//
// Ported (minimally) from
// cmd/server/backfill_db_test.go:43 ephemeralMigratedDBWithSkippedMigrations,
// for the same package-main-cannot-import-package-main reason as
// applyMigrationsForTest above.
func ephemeralDekPreflightDB(t *testing.T, skip map[string]bool) *pgxpool.Pool {
	t.Helper()
	dsn := os.Getenv("MG_TEST_DB_DSN")
	if dsn == "" {
		t.Skip("MG_TEST_DB_DSN not set — skipping dek-preflight collect() DB test")
	}
	ctx := context.Background()

	withDB := func(name string) string {
		u, err := url.Parse(dsn)
		if err != nil {
			t.Skipf("bad MG_TEST_DB_DSN: %v", err)
		}
		u.Path = "/" + name
		return u.String()
	}

	dbName := fmt.Sprintf("mg_dekpre_%d", time.Now().UnixNano())
	admin, err := pgx.Connect(ctx, withDB("postgres"))
	if err != nil {
		t.Skipf("cannot connect to admin DB: %v", err)
	}
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+dbName); err != nil {
		admin.Close(ctx)
		t.Fatalf("create ephemeral db: %v", err)
	}
	admin.Close(ctx)

	migDir, err := filepath.Abs("../../migrations")
	if err != nil {
		t.Fatalf("abs migrations dir: %v", err)
	}
	if len(skip) > 0 {
		filtered := t.TempDir()
		paths, err := filepath.Glob(filepath.Join(migDir, "*.sql"))
		if err != nil {
			t.Fatalf("glob migrations: %v", err)
		}
		for _, path := range paths {
			base := filepath.Base(path)
			if skip[base] {
				continue
			}
			b, err := os.ReadFile(path)
			if err != nil {
				t.Fatalf("read migration %s: %v", base, err)
			}
			if err := os.WriteFile(filepath.Join(filtered, base), b, 0o600); err != nil {
				t.Fatalf("copy migration %s: %v", base, err)
			}
		}
		migDir = filtered
	}

	pool, err := pgxpool.New(ctx, withDB(dbName))
	if err != nil {
		t.Fatalf("connect ephemeral db: %v", err)
	}
	if err := applyMigrationsForTest(ctx, pool, migDir); err != nil {
		pool.Close()
		t.Fatalf("migrate ephemeral db: %v", err)
	}

	t.Cleanup(func() {
		pool.Close()
		a, err := pgx.Connect(ctx, withDB("postgres"))
		if err != nil {
			return
		}
		defer a.Close(ctx)
		_, _ = a.Exec(ctx, "DROP DATABASE IF EXISTS "+dbName+" WITH (FORCE)")
	})
	return pool
}

// columnExistsForTest is a minimal information_schema probe used only to
// assert the fixture is shaped the way the test believes it is (pre- vs
// post-044) — it does not exercise collect()'s own probe, which is main.go's
// job, not this helper's.
func columnExistsForTest(ctx context.Context, pool *pgxpool.Pool, table, column string) (bool, error) {
	var exists bool
	err := pool.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM information_schema.columns
			WHERE table_schema='public' AND table_name=$1 AND column_name=$2
		)`, table, column).Scan(&exists)
	return exists, err
}

// beginReadOnly opens the same access-mode transaction run() hands to
// collect() in production (main.go:275, pgx.TxOptions{AccessMode:
// pgx.ReadOnly}) — a real BEGIN READ ONLY, not merely a read-only role — so
// the test exercises collect() exactly as it is actually invoked.
func beginReadOnly(t *testing.T, ctx context.Context, pool *pgxpool.Pool) pgx.Tx {
	t.Helper()
	tx, err := pool.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
	if err != nil {
		t.Fatalf("begin read-only tx: %v", err)
	}
	t.Cleanup(func() { tx.Rollback(ctx) })
	return tx
}

// TestCollect_PreMigration044_SchemaAbsent pins the pre-044 half of the
// branch: licenses.jwt_jti does not exist, so collect() must not reference it
// (that is exactly the staging crash), must leave PairInconsistent at 0 rather
// than fabricating a count against a nonexistent column, and must still
// classify the ciphertext row via the 3-column (” literal) rowQuery shape.
func TestCollect_PreMigration044_SchemaAbsent(t *testing.T) {
	pool := ephemeralDekPreflightDB(t, map[string]bool{"044_license_jwt_identity.sql": true})
	ctx := context.Background()

	signer := newSigner(t)
	cr := newCrypto(t, newKey(t), "v1")
	const org = "org_dekpre_pre044"
	tok, _ := storedTokenForOrg(t, signer, org)
	enc := seal(t, cr, tok, handler.LabelJWT)

	if _, err := pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1)`, org); err != nil {
		t.Fatalf("seed org: %v", err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO licenses (key_hash, org_id, tier, expires_at, active, jwt_token_enc)
		VALUES (digest($1, 'sha256'), $2, 'enterprise', NOW() + INTERVAL '30 days', TRUE, $3)`,
		"dekpre-pre044", org, enc,
	); err != nil {
		t.Fatalf("seed pre-044 license row: %v", err)
	}

	// Fixture sanity: if jwt_jti already exists, this is not actually a
	// pre-044 database and the assertions below would prove nothing.
	if exists, err := columnExistsForTest(ctx, pool, "licenses", "jwt_jti"); err != nil {
		t.Fatalf("probe jwt_jti presence: %v", err)
	} else if exists {
		t.Fatal("fixture is not pre-044: licenses.jwt_jti already exists")
	}

	tx := beginReadOnly(t, ctx, pool)
	var rep report
	if err := collect(ctx, tx, cr, signer, &rep); err != nil {
		t.Fatalf("collect() on pre-044 schema: %v", err)
	}

	if rep.JTIColumnPresent {
		t.Error("JTIColumnPresent = true on a pre-044 database")
	}
	if rep.PairInconsistent != 0 {
		t.Errorf("PairInconsistent = %d, want 0 — pre-044 must skip the pair count, not compute it against a column that does not exist", rep.PairInconsistent)
	}
	if rep.RowsPassed != 1 || rep.RowsFailed != 0 {
		t.Fatalf("RowsPassed=%d RowsFailed=%d, want 1/0 — the ciphertext row must still be classified", rep.RowsPassed, rep.RowsFailed)
	}
	if len(rep.Rows) != 1 {
		t.Fatalf("len(rep.Rows) = %d, want 1", len(rep.Rows))
	}
	// The pre-044 rowQuery selects '' (a literal, not the column) as the
	// stored JTI, which is exactly the "no persisted identity yet" shape
	// classifyRow treats as a pending rebind rather than a failure — see
	// TestClassifyRow_MissingJTIReportsRebindNotFailure in main_test.go.
	if rep.Rows[0].Class != classJTIWouldRebind {
		t.Errorf("row class = %s, want %s (storedJTI arrives as '' pre-044)", rep.Rows[0].Class, classJTIWouldRebind)
	}
}

// TestCollect_PostMigration044_SchemaPresent pins the post-044 half: with
// licenses.jwt_jti present, collect() must report JTIColumnPresent=true and
// must actually compute the pair-inconsistency count via the real
// `(jwt_token_enc IS NULL) <> (jwt_jti IS NULL)` query rather than leaving it
// at its zero value — the two schema shapes must not be indistinguishable
// from the report's perspective.
func TestCollect_PostMigration044_SchemaPresent(t *testing.T) {
	pool := ephemeralDekPreflightDB(t, nil)
	ctx := context.Background()

	signer := newSigner(t)
	cr := newCrypto(t, newKey(t), "v1")

	const consistentOrg = "org_dekpre_post044_consistent"
	tok, jti := storedTokenForOrg(t, signer, consistentOrg)
	enc := seal(t, cr, tok, handler.LabelJWT)

	const inconsistentOrg = "org_dekpre_post044_inconsistent"
	tok2, _ := storedTokenForOrg(t, signer, inconsistentOrg)
	enc2 := seal(t, cr, tok2, handler.LabelJWT)

	for _, org := range []string{consistentOrg, inconsistentOrg} {
		if _, err := pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1)`, org); err != nil {
			t.Fatalf("seed org %s: %v", org, err)
		}
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO licenses (key_hash, org_id, tier, expires_at, active, jwt_token_enc, jwt_jti)
		VALUES (digest($1, 'sha256'), $2, 'enterprise', NOW() + INTERVAL '30 days', TRUE, $3, $4)`,
		"dekpre-post044-consistent", consistentOrg, enc, jti,
	); err != nil {
		t.Fatalf("seed consistent post-044 row: %v", err)
	}
	// The exact shape collect()'s pair query targets: ciphertext present,
	// jwt_jti NULL. This is what a pod that writes jwt_token_enc without also
	// persisting jwt_jti (a partially-rolled-out old binary, or a write that
	// raced the identity backfill) leaves behind.
	if _, err := pool.Exec(ctx, `
		INSERT INTO licenses (key_hash, org_id, tier, expires_at, active, jwt_token_enc, jwt_jti)
		VALUES (digest($1, 'sha256'), $2, 'enterprise', NOW() + INTERVAL '30 days', TRUE, $3, NULL)`,
		"dekpre-post044-inconsistent", inconsistentOrg, enc2,
	); err != nil {
		t.Fatalf("seed inconsistent post-044 row: %v", err)
	}

	// Fixture sanity: if jwt_jti is missing, this is not actually a post-044
	// database and the assertions below would prove nothing.
	if exists, err := columnExistsForTest(ctx, pool, "licenses", "jwt_jti"); err != nil {
		t.Fatalf("probe jwt_jti presence: %v", err)
	} else if !exists {
		t.Fatal("fixture is not post-044: licenses.jwt_jti is missing")
	}

	tx := beginReadOnly(t, ctx, pool)
	var rep report
	if err := collect(ctx, tx, cr, signer, &rep); err != nil {
		t.Fatalf("collect() on post-044 schema: %v", err)
	}

	if !rep.JTIColumnPresent {
		t.Error("JTIColumnPresent = false on a post-044 database")
	}
	if rep.PairInconsistent != 1 {
		t.Fatalf("PairInconsistent = %d, want 1 — exactly the one deliberately-mismatched row seeded above; a count of 0 here means the pair query silently regressed back to being skipped", rep.PairInconsistent)
	}
}

// TestCollect_UnmigratedDatabasePassesInsteadOfBlocking pins the fresh-install
// branch. The hook that runs this binary is gated only on a values flag — NOT
// on .Release.IsUpgrade, which is always false under ArgoCD's `helm template`
// and would silently disable the gate in the GitOps path. That correctness
// therefore rests on the BINARY answering "nothing to preflight" for a database
// that has never been migrated. If this branch regressed, a legitimate first
// install would exit 2 and block its own deploy.
func TestCollect_UnmigratedDatabasePassesInsteadOfBlocking(t *testing.T) {
	migDir, err := filepath.Abs("../../migrations")
	if err != nil {
		t.Fatalf("abs migrations dir: %v", err)
	}
	paths, err := filepath.Glob(filepath.Join(migDir, "*.sql"))
	if err != nil {
		t.Fatalf("glob migrations: %v", err)
	}
	if len(paths) == 0 {
		t.Fatal("no migrations found — the all-skip fixture would be vacuous")
	}
	skipAll := make(map[string]bool, len(paths))
	for _, p := range paths {
		skipAll[filepath.Base(p)] = true
	}

	pool := ephemeralDekPreflightDB(t, skipAll)
	ctx := context.Background()

	// Fixture sanity: an un-migrated database must genuinely have no licenses
	// table, or this proves nothing.
	var licensesExists bool
	if err := pool.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM information_schema.tables
			WHERE table_schema='public' AND table_name='licenses'
		)`).Scan(&licensesExists); err != nil {
		t.Fatalf("probe licenses table: %v", err)
	}
	if licensesExists {
		t.Fatal("fixture is not un-migrated: licenses table exists")
	}

	tx := beginReadOnly(t, ctx, pool)
	var rep report
	if err := collect(ctx, tx, newCrypto(t, newKey(t), "v1"), newSigner(t), &rep); err != nil {
		t.Fatalf("collect() on an un-migrated database returned an error (%v); a fresh install must pass, not block its own deploy", err)
	}

	if rep.SchemaInitialized {
		t.Error("SchemaInitialized = true on a database with no licenses table")
	}
	if len(rep.BlockingItems) != 0 {
		t.Errorf("BlockingItems = %v, want none — there is no ciphertext that can conflict with the DEK", rep.BlockingItems)
	}
	// The signer-absent blocking item must not fire either: it is gated behind
	// the same early return, and a fresh install has no rows to verify.
	if rep.RowsFailed != 0 || rep.RowsPassed != 0 {
		t.Errorf("RowsPassed=%d RowsFailed=%d, want 0/0", rep.RowsPassed, rep.RowsFailed)
	}
}
