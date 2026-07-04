package main

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/url"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/crypto"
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

// Item 1: a normal backfill migrates a legacy plaintext JWT into the encrypted
// column, blanks the plaintext, and returns nil.
func TestBackfill_MigratesAndNullsPlaintextJWT(t *testing.T) {
	pool := ephemeralMigratedDBBeforePlaintextDrop(t)
	ctx := context.Background()
	cr := testCrypto(t)

	const org = "org_bf_jwt"
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	if _, err := pool.Exec(ctx,
		`INSERT INTO licenses (key, key_hash, org_id, tier, expires_at, active, jwt_token, jwt_token_enc)
		 VALUES ($1, digest($1,'sha256'), $2, 'enterprise', now()+interval '30 days', true, $3, NULL)`,
		"mg_ent_bf", org, "header.payload.signature",
	); err != nil {
		t.Fatalf("seed: %v", err)
	}

	if err := backfillEncryptedSecrets(ctx, pool, cr, quietLogger()); err != nil {
		t.Fatalf("backfill returned error: %v", err)
	}

	var plain string
	var enc []byte
	if err := pool.QueryRow(ctx,
		`SELECT COALESCE(jwt_token,''), jwt_token_enc FROM licenses WHERE org_id = $1`, org,
	).Scan(&plain, &enc); err != nil {
		t.Fatalf("read back: %v", err)
	}
	if plain != "" {
		t.Fatalf("plaintext jwt_token should be blanked, got %q", plain)
	}
	if len(enc) == 0 {
		t.Fatal("jwt_token_enc should be populated after backfill")
	}
}

// Item 2: after migration 036 drops the plaintext columns, the backfill is a
// clean no-op (returns nil) rather than erroring on every boot.
func TestBackfill_NoOpAfterColumnsDropped(t *testing.T) {
	pool := ephemeralMigratedDB(t)
	ctx := context.Background()
	cr := testCrypto(t)

	if err := backfillEncryptedSecrets(ctx, pool, cr, quietLogger()); err != nil {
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
