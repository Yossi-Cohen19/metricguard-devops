package main

import (
	"context"
	"crypto/rand"
	"encoding/base64"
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

// backfillEncryptedSecrets migrates legacy plaintext rows into the encrypted
// columns and blanks the plaintext source, so no plaintext JWT or integration
// secret remains at rest once it has run. Idempotent — it only touches rows
// whose encrypted column is still NULL. Safe to run on every boot. Migrations
// 019/020 must have been applied first (by the `--migrate` job).
//
// Note: the plaintext `licenses.key`, `licenses.jwt_token`, and
// `integration_configs.config` COLUMNS are removed by the follow-up migration
// 021 once this image is fully rolled out; until then dual-read keeps old pods
// working. This routine eliminates the plaintext *values*; 021 drops the empty
// columns.
func backfillEncryptedSecrets(ctx context.Context, pool *pgxpool.Pool, cr *crypto.Crypto, log *slog.Logger) {
	if cr == nil {
		return
	}

	// 0) key_hash catch-up + plaintext-key removal. 019 backfilled key_hash in
	// SQL, but a row written by a pre-019 pod during a rolling deploy has a
	// plaintext key and no key_hash — recompute it here (digest() == HashKey),
	// then null every plaintext key so none remains at rest.
	if _, err := pool.Exec(ctx,
		`UPDATE licenses SET key_hash = digest(key, 'sha256') WHERE key_hash IS NULL AND key IS NOT NULL`,
	); err != nil {
		log.Error("secrets backfill: key_hash catch-up", "error", err)
	}
	if ct, err := pool.Exec(ctx, `UPDATE licenses SET key = NULL WHERE key IS NOT NULL`); err != nil {
		log.Error("secrets backfill: null plaintext key", "error", err)
	} else if n := ct.RowsAffected(); n > 0 {
		log.Info("secrets backfill: nulled plaintext keys", "rows", n)
	}

	// 1) licenses.jwt_token -> jwt_token_enc (keyed by the unique org_id).
	type jwtRow struct {
		orgID string
		jwt   string
	}
	var jwts []jwtRow
	rows, err := pool.Query(ctx,
		`SELECT org_id, jwt_token FROM licenses WHERE jwt_token <> '' AND jwt_token_enc IS NULL`)
	if err != nil {
		log.Error("secrets backfill: query jwt rows", "error", err)
	} else {
		for rows.Next() {
			var r jwtRow
			if err := rows.Scan(&r.orgID, &r.jwt); err != nil {
				continue
			}
			jwts = append(jwts, r)
		}
		rows.Close()
	}
	var jwtDone int
	for _, r := range jwts {
		enc, err := cr.Encrypt([]byte(r.jwt), handler.LabelJWT)
		if err != nil {
			log.Error("secrets backfill: encrypt jwt", "error", err, "org_id", r.orgID)
			continue
		}
		if _, err := pool.Exec(ctx,
			`UPDATE licenses SET jwt_token_enc = $1, jwt_token = '' WHERE org_id = $2 AND jwt_token_enc IS NULL`,
			enc, r.orgID,
		); err != nil {
			log.Error("secrets backfill: update jwt", "error", err, "org_id", r.orgID)
			continue
		}
		jwtDone++
	}

	// 2) integration_configs.config -> config_enc (keyed by org_id+provider).
	type cfgRow struct {
		orgID    string
		provider string
		config   []byte
	}
	var cfgs []cfgRow
	crows, err := pool.Query(ctx,
		`SELECT org_id, provider, COALESCE(config, '{}'::jsonb) FROM integration_configs WHERE config_enc IS NULL`)
	if err != nil {
		log.Error("secrets backfill: query config rows", "error", err)
	} else {
		for crows.Next() {
			var r cfgRow
			if err := crows.Scan(&r.orgID, &r.provider, &r.config); err != nil {
				continue
			}
			cfgs = append(cfgs, r)
		}
		crows.Close()
	}
	var cfgDone int
	for _, r := range cfgs {
		enc, err := cr.Encrypt(r.config, handler.LabelConfig)
		if err != nil {
			log.Error("secrets backfill: encrypt config", "error", err, "org_id", r.orgID, "provider", r.provider)
			continue
		}
		if _, err := pool.Exec(ctx,
			`UPDATE integration_configs SET config_enc = $1, config = '{}'::jsonb WHERE org_id = $2 AND provider = $3 AND config_enc IS NULL`,
			enc, r.orgID, r.provider,
		); err != nil {
			log.Error("secrets backfill: update config", "error", err, "org_id", r.orgID, "provider", r.provider)
			continue
		}
		cfgDone++
	}

	if jwtDone > 0 || cfgDone > 0 {
		log.Info("secrets backfill complete", "jwt_rows", jwtDone, "config_rows", cfgDone)
	}
}

// pruneRevokedJWTs deletes revoked-JTI rows older than the maximum license-JWT
// lifetime (30-day exp + 1-day slack). A revoked JTI is dead once the token it
// names expires, so retaining it — and serving it on the public revoked-jtis
// list — is pointless. B-2 / G4 Issue 10.
func pruneRevokedJWTs(ctx context.Context, pool *pgxpool.Pool, log *slog.Logger) {
	ct, err := pool.Exec(ctx,
		`DELETE FROM revoked_jwts WHERE revoked_at < NOW() - INTERVAL '31 days'`)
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
