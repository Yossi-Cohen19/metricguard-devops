-- 020c_relax_key_constraints.sql
--
-- B-1 completion (Codex Gate-B blockers #1/#2): the API now writes ONLY key_hash
-- (never the plaintext key) and looks up by key_hash. Relax the legacy plaintext
-- `key` column so writes can omit it: drop NOT NULL and the UNIQUE
-- constraint/index (key_hash carries uniqueness now). The column is emptied by
-- the startup backfill and dropped by the follow-up 021 (now safe, since no
-- read or write statement references `key` anymore).
--
-- Idempotent.

ALTER TABLE licenses ALTER COLUMN key DROP NOT NULL;
ALTER TABLE licenses DROP CONSTRAINT IF EXISTS licenses_key_key;
DROP INDEX IF EXISTS idx_licenses_key;
