package handler

import (
	"bytes"
	"context"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/crypto"
	"github.com/metricguard/api/internal/license"
)

// These tests exercise the B-1 secrets-at-rest changes against a real,
// already-migrated PostgreSQL. They are skipped unless MG_TEST_DB_DSN points at
// a DB with migrations 019/020 applied (e.g. `make local-up` then
// `MG_TEST_DB_DSN=postgres://… go test ./internal/handler -run TestB1`).
//
// They prove, per prompts/r2_fix/sprint_03_b1_design.md §6:
//
//	(a) a hashed key validates (lookup by key_hash)
//	(b) an encrypted JWT / integration secret round-trips through the columns
//	(c) the grace-cancel UPDATE commits ('canceled' passes the 007 CHECK)
func b1TestPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	dsn := os.Getenv("MG_TEST_DB_DSN")
	if dsn == "" {
		t.Skip("MG_TEST_DB_DSN not set — skipping B-1 DB integration test")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Skipf("cannot connect to MG_TEST_DB_DSN: %v", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		t.Skipf("cannot ping MG_TEST_DB_DSN: %v", err)
	}
	return pool
}

func TestB1_HashedKeyLookup(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()

	const org = "org_b1hashtest"
	const key = "mg_ent_b1hashtest0000000000000000000000000"
	_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	defer pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)

	if _, err := pool.Exec(ctx,
		`INSERT INTO licenses (key, key_hash, org_id, tier, expires_at, active)
		 VALUES ($1, $2, $3, 'enterprise', now() + interval '30 days', true)`,
		key, license.HashKey(key), org,
	); err != nil {
		t.Fatalf("insert: %v", err)
	}

	var gotOrg string
	if err := pool.QueryRow(ctx,
		`SELECT org_id FROM licenses WHERE key_hash = $1`, license.HashKey(key),
	).Scan(&gotOrg); err != nil {
		t.Fatalf("lookup by key_hash failed: %v", err)
	}
	if gotOrg != org {
		t.Fatalf("got org %q want %q", gotOrg, org)
	}

	// A wrong key must not resolve.
	var dummy string
	if err := pool.QueryRow(ctx,
		`SELECT org_id FROM licenses WHERE key_hash = $1`, license.HashKey("mg_ent_wrong"),
	).Scan(&dummy); err == nil {
		t.Fatalf("a non-existent key hash unexpectedly matched a row")
	}
}

func TestB1_EncryptedColumnsRoundTrip(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()

	cr, err := crypto.New(map[string][]byte{"v1": bytes.Repeat([]byte{0x33}, 32)}, "v1")
	if err != nil {
		t.Fatalf("crypto.New: %v", err)
	}

	const org = "org_b1enctest"
	const jwt = "header.payload.signature"
	_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	defer pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)

	enc, err := encodeJWT(cr, jwt)
	if err != nil {
		t.Fatalf("encodeJWT: %v", err)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO licenses (key, key_hash, org_id, tier, expires_at, active, jwt_token, jwt_token_enc)
		 VALUES ($1, $2, $3, 'enterprise', now() + interval '30 days', true, '', $4)`,
		"mg_ent_enc", license.HashKey("mg_ent_enc"), org, enc,
	); err != nil {
		t.Fatalf("insert: %v", err)
	}

	var plain string
	var encBack []byte
	if err := pool.QueryRow(ctx,
		`SELECT COALESCE(jwt_token,''), jwt_token_enc FROM licenses WHERE org_id = $1`, org,
	).Scan(&plain, &encBack); err != nil {
		t.Fatalf("read: %v", err)
	}
	if plain != "" {
		t.Fatalf("plaintext jwt_token should be empty at rest, got %q", plain)
	}
	if got := decodeJWT(cr, encBack, plain); got != jwt {
		t.Fatalf("round-trip jwt = %q want %q", got, jwt)
	}
}

func TestB1_GraceCancelSpellingCommits(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()

	const org = "org_b1gracetest"
	_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	defer pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
	if _, err := pool.Exec(ctx,
		`INSERT INTO licenses (key, key_hash, org_id, tier, expires_at, active)
		 VALUES ($1, $2, $3, 'enterprise', now() + interval '30 days', true)`,
		"mg_ent_grace", license.HashKey("mg_ent_grace"), org,
	); err != nil {
		t.Fatalf("insert: %v", err)
	}

	// The fixed spelling 'canceled' must satisfy the 007_payment_status CHECK.
	if _, err := pool.Exec(ctx,
		`UPDATE licenses SET grace_until = now() + interval '7 days', payment_status = 'canceled' WHERE org_id = $1`,
		org,
	); err != nil {
		t.Fatalf("grace-cancel UPDATE with 'canceled' must commit, got: %v", err)
	}

	// The old buggy spelling 'cancelled' (two L's) must still be rejected by the
	// CHECK — proving the bug was real and the fix is the spelling, not a widened
	// constraint.
	if _, err := pool.Exec(ctx,
		`UPDATE licenses SET payment_status = 'cancelled' WHERE org_id = $1`, org,
	); err == nil {
		t.Fatalf("'cancelled' (two L's) should violate the payment_status CHECK; it did not")
	}
}
