-- 020_encrypt_jwt_and_integration_secrets.sql
--
-- B-1 / G4 Issues 2+3 (P0) — licenses.jwt_token (the Ed25519 bearer the CLI
-- caches) and integration_configs.config (Slack webhook URLs + Jira API tokens)
-- were stored plaintext. Unlike the license key these must be RECOVERABLE
-- (the JWT is read to extract its JTI for revocation; the integration secrets
-- are read to call Slack/Jira), so they are envelope-encrypted at rest, not
-- hashed.
--
-- This migration is the additive, dual-read half: it adds the ciphertext
-- columns. There is intentionally NO in-SQL backfill — the envelope uses an
-- application-held AES-256 data key (MG_CRYPTO_DEK), so existing plaintext rows
-- are migrated by the Go startup backfill (and read via dual-read in the
-- meantime). The plaintext jwt_token / config columns are removed in a later
-- migration (021) once the backfill is confirmed and all pods write ciphertext.
-- See prompts/r2_fix/sprint_03_b1_design.md §2.
--
-- Idempotent: ADD COLUMN IF NOT EXISTS.

ALTER TABLE licenses            ADD COLUMN IF NOT EXISTS jwt_token_enc BYTEA;
ALTER TABLE integration_configs ADD COLUMN IF NOT EXISTS config_enc    BYTEA;
