package main

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/crypto"
	"github.com/metricguard/api/internal/handler"
	"github.com/metricguard/api/internal/license"
)

func quietLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, &slog.HandlerOptions{Level: slog.LevelError}))
}

// ephemeralMigratedDB creates a throwaway database off MG_TEST_DB_DSN, applies
// all migrations/*.sql into it, and returns a pool + the master DSN to the new
// DB. It is fully isolated so destructive migration tests cannot disturb the
// shared test DB or race the other packages' DB-gated tests (go test runs
// packages concurrently).
func ephemeralMigratedDB(t *testing.T) *pgxpool.Pool {
	t.Helper()
	return ephemeralMigratedDBWithSkippedMigrations(t, nil)
}

func ephemeralMigratedDBBeforePlaintextDrop(t *testing.T) *pgxpool.Pool {
	t.Helper()
	return ephemeralMigratedDBWithSkippedMigrations(t, map[string]bool{
		"036_drop_plaintext_secrets.sql": true,
	})
}

func ephemeralMigratedDBWithSkippedMigrations(t *testing.T, skip map[string]bool) *pgxpool.Pool {
	t.Helper()
	dsn := os.Getenv("MG_TEST_DB_DSN")
	if dsn == "" {
		t.Skip("MG_TEST_DB_DSN not set — skipping backfill DB test")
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

	dbName := fmt.Sprintf("mg_bf_%d", time.Now().UnixNano())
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
	t.Setenv("MG_MIGRATIONS_DIR", migDir)

	pool, err := pgxpool.New(ctx, withDB(dbName))
	if err != nil {
		t.Fatalf("connect ephemeral db: %v", err)
	}
	if err := runMigrations(ctx, pool, quietLogger()); err != nil {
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

func testCrypto(t *testing.T) *crypto.Crypto {
	t.Helper()
	key := make([]byte, 32)
	for i := range key {
		key[i] = byte(i + 1)
	}
	cr, err := crypto.New(map[string][]byte{"v1": key}, "v1")
	if err != nil {
		t.Fatalf("crypto.New: %v", err)
	}
	return cr
}

func testLicenseSigner(t *testing.T) *license.Signer {
	t.Helper()
	signer, err := license.GenerateDevSigner(quietLogger())
	if err != nil {
		t.Fatalf("license.GenerateDevSigner: %v", err)
	}
	return signer
}

// Item 1: a normal backfill migrates a legacy plaintext JWT into the encrypted
// column, blanks the plaintext, and returns nil.
func TestBackfill_MigratesAndNullsPlaintextJWT(t *testing.T) {
	pool := ephemeralMigratedDBBeforePlaintextDrop(t)
	ctx := context.Background()
	cr := testCrypto(t)
	signer := testLicenseSigner(t)
	jwt, signedJTI, _, err := signer.SignLicenseJWTWithJTI(
		"org_bf_jwt", license.TierEnterprise, 30*24*time.Hour,
	)
	if err != nil {
		t.Fatalf("sign legacy jwt: %v", err)
	}

	const org = "org_bf_jwt"
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	if _, err := pool.Exec(ctx,
		`INSERT INTO licenses (key, key_hash, org_id, tier, expires_at, active, jwt_token, jwt_token_enc)
		 VALUES ($1, digest($1,'sha256'), $2, 'enterprise', now()+interval '30 days', true, $3, NULL)`,
		"mg_ent_bf", org, jwt,
	); err != nil {
		t.Fatalf("seed: %v", err)
	}

	if err := backfillEncryptedSecrets(ctx, pool, cr, signer, quietLogger()); err != nil {
		t.Fatalf("backfill returned error: %v", err)
	}

	var plain string
	var enc []byte
	var storedJTI string
	if err := pool.QueryRow(ctx,
		`SELECT COALESCE(jwt_token,''), jwt_token_enc, jwt_jti FROM licenses WHERE org_id = $1`, org,
	).Scan(&plain, &enc, &storedJTI); err != nil {
		t.Fatalf("read back: %v", err)
	}
	if plain != "" {
		t.Fatalf("plaintext jwt_token should be blanked, got %q", plain)
	}
	if len(enc) == 0 {
		t.Fatal("jwt_token_enc should be populated after backfill")
	}
	if storedJTI != signedJTI {
		t.Fatalf("persisted jwt_jti = %q, want signed identity %q", storedJTI, signedJTI)
	}
}

// Item 2: after migration 036 drops the plaintext columns, the backfill is a
// clean no-op (returns nil) rather than erroring on every boot.
func TestBackfill_NoOpAfterColumnsDropped(t *testing.T) {
	pool := ephemeralMigratedDB(t)
	ctx := context.Background()
	cr := testCrypto(t)
	signer := testLicenseSigner(t)

	if err := backfillEncryptedSecrets(ctx, pool, cr, signer, quietLogger()); err != nil {
		t.Fatalf("backfill must be a no-op after 036 drops the plaintext columns; got error: %v", err)
	}

	// Probe helper agrees the columns are gone.
	for _, c := range []struct {
		table, col string
	}{
		{"licenses", "key"},
		{"licenses", "jwt_token"},
		{"integration_configs", "config"},
	} {
		exists, err := columnExists(ctx, pool, c.table, c.col)
		if err != nil {
			t.Fatalf("columnExists(%s.%s): %v", c.table, c.col, err)
		}
		if exists {
			t.Fatalf("expected %s.%s to be dropped", c.table, c.col)
		}
	}
}

func TestBackfillLicenseJWTJTIs_VerifiesAndPersistsCanonicalIdentity(t *testing.T) {
	pool := ephemeralMigratedDB(t)
	ctx := context.Background()
	cr := testCrypto(t)
	signer := testLicenseSigner(t)
	const org = "org_jti_backfill_valid"

	jwt, signedJTI, _, err := signer.SignLicenseJWTWithJTI(
		org, license.TierEnterprise, 30*24*time.Hour,
	)
	if err != nil {
		t.Fatalf("sign predecessor jwt: %v", err)
	}
	enc, err := cr.Encrypt([]byte(jwt), handler.LabelJWT)
	if err != nil {
		t.Fatalf("encrypt predecessor jwt: %v", err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1)`, org); err != nil {
		t.Fatalf("seed org: %v", err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO licenses (
			key_hash, org_id, tier, expires_at, active, jwt_token_enc
		) VALUES (digest($1, 'sha256'), $2, 'enterprise', NOW() + INTERVAL '30 days', TRUE, $3)`,
		"jti-backfill-valid", org, enc,
	); err != nil {
		t.Fatalf("seed encrypted predecessor: %v", err)
	}

	if err := backfillLicenseJWTJTIs(ctx, pool, cr, signer, quietLogger()); err != nil {
		t.Fatalf("identity backfill: %v", err)
	}
	// The operation is idempotent once the signed identity is bound.
	if err := backfillLicenseJWTJTIs(ctx, pool, cr, signer, quietLogger()); err != nil {
		t.Fatalf("idempotent identity backfill: %v", err)
	}
	var storedJTI string
	if err := pool.QueryRow(ctx,
		`SELECT jwt_jti FROM licenses WHERE org_id = $1`, org,
	).Scan(&storedJTI); err != nil {
		t.Fatalf("read persisted identity: %v", err)
	}
	if storedJTI != signedJTI {
		t.Fatalf("persisted jwt_jti = %q, want %q", storedJTI, signedJTI)
	}
}

func TestBackfillLicenseJWTJTIs_RebindsStaleNonNullIdentityBeforeClosure(t *testing.T) {
	pool := ephemeralMigratedDB(t)
	ctx := context.Background()
	cr := testCrypto(t)
	signer := testLicenseSigner(t)
	const (
		org      = "org_jti_backfill_stale_nonnull"
		staleJTI = "bf000000-0000-4000-8000-000000000001"
	)

	jwt, signedJTI, _, err := signer.SignLicenseJWTWithJTI(
		org, license.TierEnterprise, 30*24*time.Hour,
	)
	if err != nil {
		t.Fatalf("sign current encrypted jwt: %v", err)
	}
	enc, err := cr.Encrypt([]byte(jwt), handler.LabelJWT)
	if err != nil {
		t.Fatalf("encrypt current jwt: %v", err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1)`, org); err != nil {
		t.Fatalf("seed org: %v", err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO licenses (
			key_hash, org_id, tier, expires_at, active, jwt_token_enc, jwt_jti
		) VALUES (digest($1, 'sha256'), $2, 'enterprise',
			NOW() + INTERVAL '30 days', TRUE, $3, $4)`,
		"jti-backfill-stale", org, enc, staleJTI,
	); err != nil {
		t.Fatalf("seed stale identity: %v", err)
	}

	if err := backfillLicenseJWTJTIs(ctx, pool, cr, signer, quietLogger()); err != nil {
		t.Fatalf("full pre-closure verification: %v", err)
	}
	var storedJTI string
	if err := pool.QueryRow(ctx,
		`SELECT jwt_jti FROM licenses WHERE org_id = $1`, org,
	).Scan(&storedJTI); err != nil {
		t.Fatalf("read rebound identity: %v", err)
	}
	if storedJTI != signedJTI || storedJTI == staleJTI {
		t.Fatalf("rebound jwt_jti = %q, want signed %q (stale %q)",
			storedJTI, signedJTI, staleJTI)
	}
}

func TestBackfillLicenseJWTJTIs_ValidatedClosureDecouplesSignerRotation(t *testing.T) {
	pool := ephemeralMigratedDB(t)
	ctx := context.Background()
	cr := testCrypto(t)
	predecessorSigner := testLicenseSigner(t)
	currentSigner := testLicenseSigner(t)
	const org = "org_jti_backfill_closed_old_signer"

	jwt, signedJTI, _, err := predecessorSigner.SignLicenseJWTWithJTI(
		org, license.TierEnterprise, 30*24*time.Hour,
	)
	if err != nil {
		t.Fatalf("sign predecessor jwt: %v", err)
	}
	enc, err := cr.Encrypt([]byte(jwt), handler.LabelJWT)
	if err != nil {
		t.Fatalf("encrypt predecessor jwt: %v", err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1)`, org); err != nil {
		t.Fatalf("seed org: %v", err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO licenses (
			key_hash, org_id, tier, expires_at, active, jwt_token_enc, jwt_jti
		) VALUES (digest($1, 'sha256'), $2, 'enterprise',
			NOW() + INTERVAL '30 days', TRUE, $3, $4)`,
		"jti-backfill-closed", org, enc, signedJTI,
	); err != nil {
		t.Fatalf("seed source-bound predecessor: %v", err)
	}
	closureBytes, err := os.ReadFile(
		"../../migrations/pending/045_validate_license_jwt_identity.sql",
	)
	if err != nil {
		t.Fatalf("read pending migration 045: %v", err)
	}
	if _, err := pool.Exec(ctx, string(closureBytes)); err != nil {
		t.Fatalf("apply identity closure: %v", err)
	}

	if err := backfillLicenseJWTJTIs(ctx, pool, cr, currentSigner, quietLogger()); err != nil {
		t.Fatalf("validated closure must not reverify with rotated signer: %v", err)
	}
}

func TestBackfillLicenseJWTJTIs_FailsClosedOnCorruptCiphertext(t *testing.T) {
	pool := ephemeralMigratedDB(t)
	ctx := context.Background()
	cr := testCrypto(t)
	signer := testLicenseSigner(t)
	const org = "org_jti_backfill_corrupt"

	if _, err := pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1)`, org); err != nil {
		t.Fatalf("seed org: %v", err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO licenses (
			key_hash, org_id, tier, expires_at, active, jwt_token_enc
		) VALUES (digest($1, 'sha256'), $2, 'enterprise', NOW() + INTERVAL '30 days', TRUE, $3)`,
		"jti-backfill-corrupt", org, []byte("not-envelope-ciphertext"),
	); err != nil {
		t.Fatalf("seed corrupt predecessor: %v", err)
	}

	err := backfillLicenseJWTJTIs(ctx, pool, cr, signer, quietLogger())
	if err == nil || !strings.Contains(err.Error(), "license JWT identity backfill incomplete") {
		t.Fatalf("corrupt ciphertext backfill error = %v, want incomplete fail-closed error", err)
	}
	var storedJTI *string
	if err := pool.QueryRow(ctx,
		`SELECT jwt_jti FROM licenses WHERE org_id = $1`, org,
	).Scan(&storedJTI); err != nil {
		t.Fatalf("read corrupt identity state: %v", err)
	}
	if storedJTI != nil {
		t.Fatalf("corrupt ciphertext fabricated jwt_jti %q", *storedJTI)
	}
}

func TestBackfillLicenseJWTJTIs_RequiresPredecessorSignerBeforeRotation(t *testing.T) {
	pool := ephemeralMigratedDB(t)
	ctx := context.Background()
	cr := testCrypto(t)
	predecessorSigner := testLicenseSigner(t)
	currentSigner := testLicenseSigner(t)
	const org = "org_jti_backfill_old_signer"

	jwt, _, _, err := predecessorSigner.SignLicenseJWTWithJTI(
		org, license.TierEnterprise, 30*24*time.Hour,
	)
	if err != nil {
		t.Fatalf("sign predecessor jwt: %v", err)
	}
	enc, err := cr.Encrypt([]byte(jwt), handler.LabelJWT)
	if err != nil {
		t.Fatalf("encrypt predecessor jwt: %v", err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1)`, org); err != nil {
		t.Fatalf("seed org: %v", err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO licenses (
			key_hash, org_id, tier, expires_at, active, jwt_token_enc
		) VALUES (digest($1, 'sha256'), $2, 'enterprise', NOW() + INTERVAL '30 days', TRUE, $3)`,
		"jti-backfill-old-signer", org, enc,
	); err != nil {
		t.Fatalf("seed old-signer predecessor: %v", err)
	}

	err = backfillLicenseJWTJTIs(ctx, pool, cr, currentSigner, quietLogger())
	if err == nil || !strings.Contains(err.Error(), "verify JWT identity") ||
		!strings.Contains(err.Error(), "license JWT identity backfill incomplete") {
		t.Fatalf("old-signer backfill error = %v, want verification + incomplete errors", err)
	}
	var storedJTI *string
	if err := pool.QueryRow(ctx,
		`SELECT jwt_jti FROM licenses WHERE org_id = $1`, org,
	).Scan(&storedJTI); err != nil {
		t.Fatalf("read old-signer identity state: %v", err)
	}
	if storedJTI != nil {
		t.Fatalf("unverified old-signer ciphertext fabricated jwt_jti %q", *storedJTI)
	}
}

func TestMigration041_BackfillsOnlyProvableHistoricalFindings(t *testing.T) {
	pool := ephemeralMigratedDBWithSkippedMigrations(t, map[string]bool{
		"041_sarif_report_parse_state.sql": true,
	})
	ctx := context.Background()
	const (
		org              = "org_migration_041"
		findingsReport   = "04100000-0000-0000-0000-000000000001"
		emptyReport      = "04100000-0000-0000-0000-000000000002"
		postApplyPartial = "04100000-0000-0000-0000-000000000003"
	)

	if _, err := pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1)`, org); err != nil {
		t.Fatalf("seed org: %v", err)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO sarif_reports (id, org_id, repository, raw_report)
		 VALUES ($1, $3, 'acme/with-findings', '{}'::jsonb),
		        ($2, $3, 'acme/empty', '{}'::jsonb)`,
		findingsReport, emptyReport, org,
	); err != nil {
		t.Fatalf("seed historical reports: %v", err)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO findings (report_id, org_id, rule_id, severity, repository)
		 VALUES ($1, $2, 'MG-MIGRATION-041', 'high', 'acme/with-findings')`,
		findingsReport, org,
	); err != nil {
		t.Fatalf("seed historical finding: %v", err)
	}

	up, err := os.ReadFile("../../migrations/041_sarif_report_parse_state.sql")
	if err != nil {
		t.Fatalf("read migration 041: %v", err)
	}
	down, err := os.ReadFile("../../migrations/down/041_sarif_report_parse_state_down.sql")
	if err != nil {
		t.Fatalf("read down migration 041: %v", err)
	}
	apply := func(label string, sql []byte) {
		t.Helper()
		if _, err := pool.Exec(ctx, string(sql)); err != nil {
			t.Fatalf("%s: %v", label, err)
		}
	}
	state := func(reportID string) string {
		t.Helper()
		var got string
		if err := pool.QueryRow(ctx,
			`SELECT parse_state FROM sarif_reports WHERE id = $1`, reportID,
		).Scan(&got); err != nil {
			t.Fatalf("read parse state for %s: %v", reportID, err)
		}
		return got
	}

	apply("initial apply", up)
	if got := state(findingsReport); got != "findings" {
		t.Fatalf("historical report with stored finding = %q, want findings", got)
	}
	if got := state(emptyReport); got != "needs_attention" {
		t.Fatalf("historical empty report = %q, want needs_attention", got)
	}

	// A post-migration partial parse can have stored findings while remaining
	// needs_attention. Rerunning 041 must not overwrite that proven state.
	if _, err := pool.Exec(ctx,
		`INSERT INTO sarif_reports (id, org_id, repository, raw_report, parse_state)
		 VALUES ($1, $2, 'acme/partial', '{}'::jsonb, 'needs_attention')`,
		postApplyPartial, org,
	); err != nil {
		t.Fatalf("seed post-apply partial report: %v", err)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO findings (report_id, org_id, rule_id, severity, repository)
		 VALUES ($1, $2, 'MG-MIGRATION-PARTIAL', 'high', 'acme/partial')`,
		postApplyPartial, org,
	); err != nil {
		t.Fatalf("seed post-apply partial finding: %v", err)
	}
	apply("rerun", up)
	if got := state(postApplyPartial); got != "needs_attention" {
		t.Fatalf("rerun changed post-apply partial state to %q", got)
	}

	if _, err := pool.Exec(ctx, `DELETE FROM sarif_reports WHERE id = $1`, postApplyPartial); err != nil {
		t.Fatalf("remove post-apply probe: %v", err)
	}
	apply("rollback", down)
	if exists, err := columnExists(ctx, pool, "sarif_reports", "parse_state"); err != nil {
		t.Fatalf("check rolled-back column: %v", err)
	} else if exists {
		t.Fatal("rollback left sarif_reports.parse_state present")
	}
	apply("reapply", up)
	if got := state(findingsReport); got != "findings" {
		t.Fatalf("reapplied historical findings state = %q", got)
	}
	if got := state(emptyReport); got != "needs_attention" {
		t.Fatalf("reapplied historical empty state = %q", got)
	}
}
