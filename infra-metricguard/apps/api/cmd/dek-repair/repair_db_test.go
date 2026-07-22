package main

import (
	"context"
	"crypto/rand"
	"errors"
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

// This file exercises repairInTx against a real database, because every
// property worth having here is a property of the transaction: what it refuses,
// what it writes, and what it leaves behind. The harness mirrors
// cmd/dek-preflight/collect_db_test.go, which in turn ports
// cmd/server/backfill_db_test.go's ephemeral-database pattern.
//
// Each test rolls its transaction back, so the assertions are made against the
// same code path a --confirm run takes; only the caller's Commit differs.

func newKey(t *testing.T) []byte {
	t.Helper()
	k := make([]byte, 32)
	if _, err := rand.Read(k); err != nil {
		t.Fatalf("rand: %v", err)
	}
	return k
}

func newCrypto(t *testing.T, key []byte, dekID string) *crypto.Crypto {
	t.Helper()
	c, err := crypto.New(map[string][]byte{dekID: key}, dekID)
	if err != nil {
		t.Fatalf("crypto.New: %v", err)
	}
	return c
}

func newSigner(t *testing.T) *license.Signer {
	t.Helper()
	s, err := license.GenerateDevSigner(slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatalf("GenerateDevSigner: %v", err)
	}
	return s
}

// sealedTokenFor returns ciphertext for a real signed license JWT, shaped
// exactly like a live licenses.jwt_token_enc value.
func sealedTokenFor(t *testing.T, c *crypto.Crypto, s *license.Signer, org string) []byte {
	t.Helper()
	tok, _, err := s.SignLicenseJWT(org, license.TierEnterprise, 30*24*time.Hour)
	if err != nil {
		t.Fatalf("SignLicenseJWT: %v", err)
	}
	enc, err := c.Encrypt([]byte(tok), handler.LabelJWT)
	if err != nil {
		t.Fatalf("Encrypt: %v", err)
	}
	return enc
}

func ephemeralRepairDB(t *testing.T) *pgxpool.Pool {
	t.Helper()
	dsn := os.Getenv("MG_TEST_DB_DSN")
	if dsn == "" {
		t.Skip("MG_TEST_DB_DSN not set — skipping dek-repair DB test")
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

	dbName := fmt.Sprintf("mg_dekrep_%d", time.Now().UnixNano())
	admin, err := pgx.Connect(ctx, withDB("postgres"))
	if err != nil {
		t.Skipf("cannot connect to admin DB: %v", err)
	}
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+dbName); err != nil {
		admin.Close(ctx)
		t.Fatalf("create ephemeral db: %v", err)
	}
	admin.Close(ctx)

	pool, err := pgxpool.New(ctx, withDB(dbName))
	if err != nil {
		t.Fatalf("connect ephemeral db: %v", err)
	}
	migDir, err := filepath.Abs("../../migrations")
	if err != nil {
		t.Fatalf("abs migrations dir: %v", err)
	}
	paths, err := filepath.Glob(filepath.Join(migDir, "*.sql"))
	if err != nil || len(paths) == 0 {
		t.Fatalf("glob migrations: %v (%d found)", err, len(paths))
	}
	for _, p := range paths {
		b, readErr := os.ReadFile(p)
		if readErr != nil {
			t.Fatalf("read migration %s: %v", filepath.Base(p), readErr)
		}
		if _, execErr := pool.Exec(ctx, string(b)); execErr != nil {
			pool.Close()
			t.Fatalf("apply migration %s: %v", filepath.Base(p), execErr)
		}
	}

	t.Cleanup(func() {
		pool.Close()
		a, connErr := pgx.Connect(ctx, withDB("postgres"))
		if connErr != nil {
			return
		}
		defer a.Close(ctx)
		_, _ = a.Exec(ctx, "DROP DATABASE IF EXISTS "+dbName+" WITH (FORCE)")
	})
	return pool
}

// seedLicense inserts one org + licenses row carrying the supplied ciphertext.
func seedLicense(t *testing.T, pool *pgxpool.Pool, org string, enc []byte, jti *string) {
	t.Helper()
	ctx := context.Background()
	if _, err := pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1)`, org); err != nil {
		t.Fatalf("seed org: %v", err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO licenses (key_hash, org_id, tier, expires_at, active, jwt_token_enc, jwt_jti)
		VALUES (digest($1, 'sha256'), $2, 'enterprise', NOW() + INTERVAL '30 days', TRUE, $3, $4)`,
		"dekrep-"+org, org, enc, jti,
	); err != nil {
		t.Fatalf("seed license row: %v", err)
	}
}

func beginTx(t *testing.T, pool *pgxpool.Pool) pgx.Tx {
	t.Helper()
	tx, err := pool.Begin(context.Background())
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	t.Cleanup(func() { _ = tx.Rollback(context.Background()) })
	return tx
}

// TestRepairInTx_RefusesRowThatStillDecrypts is the single most important test
// in this package. The tool's authority to destroy ciphertext rests entirely on
// having proved, under the live key, that the ciphertext is unopenable. If that
// check ever regressed, a mistyped org id would silently destroy a healthy
// tenant's license instead of erroring.
func TestRepairInTx_RefusesRowThatStillDecrypts(t *testing.T) {
	pool := ephemeralRepairDB(t)
	key := newKey(t)
	cr := newCrypto(t, key, "v1")
	signer := newSigner(t)

	const org = "org_dekrep_healthy"
	enc := sealedTokenFor(t, cr, signer, org)
	seedLicense(t, pool, org, enc, nil)

	rec := record{}
	err := repairInTx(context.Background(), beginTx(t, pool), cr, org, &rec)
	if err == nil {
		t.Fatal("repairInTx cleared a row that still decrypts — the undecryptability proof is not gating the write")
	}
	var refusal *refused
	if !errors.As(err, &refusal) {
		t.Fatalf("want a refusal, got a plain error: %v", err)
	}
	if !strings.Contains(refusal.why, "DECRYPTS") {
		t.Errorf("refusal reason = %q, want it to name the decryptability of the row", refusal.why)
	}
	if rec.LicensesRowsAffected != 0 {
		t.Errorf("LicensesRowsAffected = %d, want 0 — nothing may be written on a refusal", rec.LicensesRowsAffected)
	}

	// And the row must still be there, intact.
	var stillPresent bool
	if err := pool.QueryRow(context.Background(),
		`SELECT jwt_token_enc IS NOT NULL FROM licenses WHERE org_id = $1`, org,
	).Scan(&stillPresent); err != nil {
		t.Fatalf("re-read row: %v", err)
	}
	if !stillPresent {
		t.Fatal("the healthy row's ciphertext was destroyed")
	}
}

// TestRepairInTx_ClearsOrphanedRowAndRecordsGap covers the intended path: a row
// sealed under key material the environment no longer holds.
func TestRepairInTx_ClearsOrphanedRowAndRecordsGap(t *testing.T) {
	pool := ephemeralRepairDB(t)
	signer := newSigner(t)

	// Seal under a DIFFERENT key, then hand the tool the current one — the exact
	// staging incident: same dek_id "v1", replaced key material.
	orphanedCrypto := newCrypto(t, newKey(t), "v1")
	currentCrypto := newCrypto(t, newKey(t), "v1")

	const org = "org_dekrep_orphan"
	enc := sealedTokenFor(t, orphanedCrypto, signer, org)
	seedLicense(t, pool, org, enc, nil) // jwt_jti NULL => the pair is inconsistent

	rec := record{}
	tx := beginTx(t, pool)
	if err := repairInTx(context.Background(), tx, currentCrypto, org, &rec); err != nil {
		t.Fatalf("repairInTx refused a genuinely orphaned row: %v", err)
	}

	if rec.Before.DecryptsUnderCurrentDEK {
		t.Error("fixture is wrong: the row decrypts under the current DEK")
	}
	if rec.LicensesRowsAffected != 1 {
		t.Errorf("LicensesRowsAffected = %d, want exactly 1", rec.LicensesRowsAffected)
	}
	if rec.After.CiphertextPresent || rec.After.JTIPresent {
		t.Error("post-clear state still carries ciphertext or a JTI — both columns must be cleared together")
	}
	if rec.PairInconsistentBefore != 1 || rec.PairInconsistentAfter != 0 {
		t.Errorf("pair inconsistency %d -> %d, want 1 -> 0",
			rec.PairInconsistentBefore, rec.PairInconsistentAfter)
	}
	if !rec.GapRowRecorded {
		t.Error("no license_revocation_gaps row recorded — the predecessor token can never be tombstoned, which is exactly what that table exists to capture")
	}
	if rec.Before.CiphertextSHA256 == "" {
		t.Error("no ciphertext digest captured — the mutation would not be auditable after the fact")
	}

	// The gap row must be visible inside the same transaction, with the
	// constants the schema CHECKs accept.
	var op, reason string
	if err := tx.QueryRow(context.Background(), `
		SELECT operation, reason_code FROM license_revocation_gaps WHERE org_id = $1`, org,
	).Scan(&op, &reason); err != nil {
		t.Fatalf("read back gap row: %v", err)
	}
	if op != gapOperation || reason != gapReason {
		t.Errorf("gap row = (%s, %s), want (%s, %s)", op, reason, gapOperation, gapReason)
	}
}

// TestRepairInTx_RefusesUnknownOrg guards the mistyped-org-id case.
func TestRepairInTx_RefusesUnknownOrg(t *testing.T) {
	pool := ephemeralRepairDB(t)
	rec := record{}
	err := repairInTx(context.Background(), beginTx(t, pool),
		newCrypto(t, newKey(t), "v1"), "org_does_not_exist", &rec)
	var refusal *refused
	if err == nil || !errors.As(err, &refusal) {
		t.Fatalf("want a refusal for an unknown org, got %v", err)
	}
}

// TestRepairInTx_RefusesRowWithNoCiphertext guards double-application: a second
// run against an already-repaired row must be a no-op refusal, not a write.
func TestRepairInTx_RefusesRowWithNoCiphertext(t *testing.T) {
	pool := ephemeralRepairDB(t)
	const org = "org_dekrep_already_clear"
	seedLicense(t, pool, org, nil, nil)

	rec := record{}
	err := repairInTx(context.Background(), beginTx(t, pool),
		newCrypto(t, newKey(t), "v1"), org, &rec)
	var refusal *refused
	if err == nil || !errors.As(err, &refusal) {
		t.Fatalf("want a refusal for an already-clear row, got %v", err)
	}
	if rec.LicensesRowsAffected != 0 {
		t.Errorf("LicensesRowsAffected = %d, want 0", rec.LicensesRowsAffected)
	}
}
