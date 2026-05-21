-- down/019_license_key_hash_down.sql
--
-- Reverse of 019_license_key_hash.sql. Clean inverse — the plaintext `key`
-- column is still present during the dual-read window, so dropping key_hash
-- loses no data.
--
-- Run order (per down/README.md): roll the API back to a pre-019 image FIRST
-- (so no handler queries WHERE key_hash = $1), then apply this, then remove the
-- schema_migrations row.
--
-- Idempotent.

DROP INDEX IF EXISTS idx_licenses_key_hash;
ALTER TABLE licenses DROP COLUMN IF EXISTS key_hash;
