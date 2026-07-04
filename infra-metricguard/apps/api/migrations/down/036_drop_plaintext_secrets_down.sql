-- Down for 036_drop_plaintext_secrets.sql
--
-- Recreates the legacy plaintext columns as NULLable schema placeholders only.
-- The removed values are NOT restorable from the encrypted/hash columns:
--
--   * licenses.key was intentionally replaced by one-way key_hash.
--   * licenses.jwt_token and integration_configs.config were intentionally
--     dropped after the encrypted columns became authoritative.
--
-- Restore plaintext values only from an RDS PITR/snapshot if a coordinated
-- rollback to a pre-036 image genuinely requires them. This down migration does
-- not recreate plaintext indexes or defaults; the columns come back empty.
--
-- Run order: roll the API back to a compatible image FIRST.
--
-- Idempotent.

ALTER TABLE licenses            ADD COLUMN IF NOT EXISTS key TEXT;
ALTER TABLE licenses            ADD COLUMN IF NOT EXISTS jwt_token TEXT;
ALTER TABLE integration_configs ADD COLUMN IF NOT EXISTS config JSONB;
