package main

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/config"
	"github.com/metricguard/api/internal/crypto"
	"github.com/metricguard/api/internal/handler"
)

// buildCrypto constructs the envelope-encryption engine for secrets at rest
// (B-1). The data key is base64-encoded in MG_CRYPTO_DEK (ESO-synced from AWS
// Secrets Manager). In dev a missing key yields an ephemeral key so local runs
// work; in non-dev config.Validate already required the key. Fails closed on a
// malformed key — never silently stores plaintext.
func buildCrypto(cfg *config.Config, log *slog.Logger) (*crypto.Crypto, error) {
	dekID := cfg.CryptoDEKID
	if dekID == "" {
		dekID = "v1"
	}
	if cfg.CryptoDEK == "" {
		key := make([]byte, 32)
		if _, err := rand.Read(key); err != nil {
			return nil, err
		}
		log.Warn("secrets crypto: using an ephemeral data key (dev only; encrypted rows will not survive a restart)")
		return crypto.New(map[string][]byte{dekID: key}, dekID)
	}
	key, err := base64.StdEncoding.DecodeString(strings.TrimSpace(cfg.CryptoDEK))
	if err != nil {
		return nil, fmt.Errorf("MG_CRYPTO_DEK is not valid base64: %w", err)
	}
	c, err := crypto.New(map[string][]byte{dekID: key}, dekID)
	if err != nil {
		return nil, err
	}
	log.Info("secrets crypto initialised", "dek_id", dekID)
	return c, nil
}

// columnExists reports whether a column is still present in the public schema.
// The plaintext secret columns are dropped by migration 036 once this image is
// fully rolled out; after that the backfill must be a clean no-op rather than a
// source of undefined-column (42703) errors on every boot. Probing
// information_schema lets 036 and this backfill ship in either order.
func columnExists(ctx context.Context, pool *pgxpool.Pool, table, column string) (bool, error) {
	var exists bool
	err := pool.QueryRow(ctx,
		`SELECT EXISTS (
			SELECT 1 FROM information_schema.columns
			WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2
		)`, table, column,
	).Scan(&exists)
	return exists, err
}

// backfillEncryptedSecrets migrates legacy plaintext rows into the encrypted
// columns and blanks the plaintext source, so no plaintext JWT or integration
// secret remains at rest once it has run. Idempotent — it only touches rows
// whose encrypted column is still NULL. Safe to run on every boot. Migrations
// 019/020 must have been applied first (by the `--migrate` job).
//
// Returns a joined error if any pass failed; the caller fails closed outside dev
// (serving with half-migrated secrets surfaces empty integration configs / can
// miss JTI revocations). Each plaintext pass is guarded by a column-existence
// check so the routine is a no-op once migration 036 drops the plaintext
// `licenses.key`, `licenses.jwt_token`, and `integration_configs.config`
// columns. This routine eliminates the plaintext *values*; 036 drops the empty
// columns.
func backfillEncryptedSecrets(ctx context.Context, pool *pgxpool.Pool, cr *crypto.Crypto, log *slog.Logger) error {
	if cr == nil {
		return nil
	}

	var errs []error

	keyCol, err := columnExists(ctx, pool, "licenses", "key")
	if err != nil {
		errs = append(errs, fmt.Errorf("probe licenses.key: %w", err))
	}
	jwtCol, err := columnExists(ctx, pool, "licenses", "jwt_token")
	if err != nil {
		errs = append(errs, fmt.Errorf("probe licenses.jwt_token: %w", err))
	}
	cfgCol, err := columnExists(ctx, pool, "integration_configs", "config")
	if err != nil {
		errs = append(errs, fmt.Errorf("probe integration_configs.config: %w", err))
	}

	// 0) key_hash catch-up + plaintext-key removal. 019 backfilled key_hash in
	// SQL, but a row written by a pre-019 pod during a rolling deploy has a
	// plaintext key and no key_hash — recompute it here (digest() == HashKey),
	// then null every plaintext key so none remains at rest. Skipped once 036
	// has dropped the column.
	if keyCol {
		if _, err := pool.Exec(ctx,
			`UPDATE licenses SET key_hash = digest(key, 'sha256') WHERE key_hash IS NULL AND key IS NOT NULL`,
		); err != nil {
			errs = append(errs, fmt.Errorf("key_hash catch-up: %w", err))
		}
		if ct, err := pool.Exec(ctx, `UPDATE licenses SET key = NULL WHERE key IS NOT NULL`); err != nil {
			errs = append(errs, fmt.Errorf("null plaintext key: %w", err))
		} else if n := ct.RowsAffected(); n > 0 {
			log.Info("secrets backfill: nulled plaintext keys", "rows", n)
		}
	}

	// 1) licenses.jwt_token -> jwt_token_enc (keyed by the unique org_id).
	var jwtDone int
	if jwtCol {
		type jwtRow struct {
			orgID string
			jwt   string
		}
		var jwts []jwtRow
		rows, err := pool.Query(ctx,
			`SELECT org_id, jwt_token FROM licenses WHERE jwt_token <> '' AND jwt_token_enc IS NULL`)
		if err != nil {
			errs = append(errs, fmt.Errorf("query jwt rows: %w", err))
		} else {
			for rows.Next() {
				var r jwtRow
				if err := rows.Scan(&r.orgID, &r.jwt); err != nil {
					errs = append(errs, fmt.Errorf("scan jwt row: %w", err))
					continue
				}
				jwts = append(jwts, r)
			}
			rows.Close()
		}
		for _, r := range jwts {
			enc, err := cr.Encrypt([]byte(r.jwt), handler.LabelJWT)
			if err != nil {
				errs = append(errs, fmt.Errorf("encrypt jwt (org %s): %w", r.orgID, err))
				continue
			}
			if _, err := pool.Exec(ctx,
				`UPDATE licenses SET jwt_token_enc = $1, jwt_token = '' WHERE org_id = $2 AND jwt_token_enc IS NULL`,
				enc, r.orgID,
			); err != nil {
				errs = append(errs, fmt.Errorf("update jwt (org %s): %w", r.orgID, err))
				continue
			}
			jwtDone++
		}
	}

	// 2) integration_configs.config -> config_enc (keyed by org_id+provider).
	var cfgDone int
	if cfgCol {
		type cfgRow struct {
			orgID    string
			provider string
			config   []byte
		}
		var cfgs []cfgRow
		crows, err := pool.Query(ctx,
			`SELECT org_id, provider, COALESCE(config, '{}'::jsonb) FROM integration_configs WHERE config_enc IS NULL`)
		if err != nil {
			errs = append(errs, fmt.Errorf("query config rows: %w", err))
		} else {
			for crows.Next() {
				var r cfgRow
				if err := crows.Scan(&r.orgID, &r.provider, &r.config); err != nil {
					errs = append(errs, fmt.Errorf("scan config row: %w", err))
					continue
				}
				cfgs = append(cfgs, r)
			}
			crows.Close()
		}
		for _, r := range cfgs {
			enc, err := cr.Encrypt(r.config, handler.LabelConfig)
			if err != nil {
				errs = append(errs, fmt.Errorf("encrypt config (org %s provider %s): %w", r.orgID, r.provider, err))
				continue
			}
			if _, err := pool.Exec(ctx,
				`UPDATE integration_configs SET config_enc = $1, config = '{}'::jsonb WHERE org_id = $2 AND provider = $3 AND config_enc IS NULL`,
				enc, r.orgID, r.provider,
			); err != nil {
				errs = append(errs, fmt.Errorf("update config (org %s provider %s): %w", r.orgID, r.provider, err))
				continue
			}
			cfgDone++
		}
	}

	if jwtDone > 0 || cfgDone > 0 {
		log.Info("secrets backfill complete", "jwt_rows", jwtDone, "config_rows", cfgDone)
	}
	return errors.Join(errs...)
}

// pruneRevokedJWTs deletes revoked-JTI rows only after the maximum license-JWT
// lifetime (30-day exp), the longest shipped CLI grace ceiling (legacy clients
// allowed 7 days; current clients allow 72 hours), and one day of safety have
// all elapsed. Pruning before that compatibility window closes could let a
// valid full resync forget a still-usable revoked entitlement. B-2 / G4 Issue 10.
const pruneRevokedJWTsSQL = `DELETE FROM revoked_jwts WHERE revoked_at < NOW() - INTERVAL '38 days'`

func pruneRevokedJWTs(ctx context.Context, pool *pgxpool.Pool, log *slog.Logger) {
	ct, err := pool.Exec(ctx, pruneRevokedJWTsSQL)
	if err != nil {
		log.Error("revoked_jwts prune failed", "error", err)
		return
	}
	if n := ct.RowsAffected(); n > 0 {
		log.Info("revoked_jwts prune", "rows_deleted", n)
	}
}

// pruneProcessedStripeEvents deletes Stripe idempotency rows older than 30
// days. The table records one row per processed Stripe event purely to make
// webhook delivery idempotent (the ON CONFLICT guard); once an event is well
// past Stripe's own retry horizon (~3 days) the row serves no purpose and the
// table would otherwise grow forever. The received_at index (migration 014)
// makes this prune cheap. G4 Issue 9.
// pruneProcessedStripeEventsSQL is the retention DELETE, extracted as a const
// so the 30-day window is unit-testable without a live DB.
const pruneProcessedStripeEventsSQL = `DELETE FROM processed_stripe_events WHERE received_at < NOW() - INTERVAL '30 days'`

func pruneProcessedStripeEvents(ctx context.Context, pool *pgxpool.Pool, log *slog.Logger) {
	ct, err := pool.Exec(ctx, pruneProcessedStripeEventsSQL)
	if err != nil {
		log.Error("processed_stripe_events prune failed", "error", err)
		return
	}
	if n := ct.RowsAffected(); n > 0 {
		log.Info("processed_stripe_events prune", "rows_deleted", n)
	}
}
