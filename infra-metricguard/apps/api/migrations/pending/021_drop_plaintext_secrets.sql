-- 021_drop_plaintext_secrets.sql  (PENDING — applied manually, NOT auto-run)
--
-- B-1 bar-closing step: removes the plaintext secret COLUMNS now that the
-- encrypted columns (key_hash, jwt_token_enc, config_enc) carry the live values
-- and the Go startup backfill has emptied every plaintext value.
--
-- WHY THIS IS NOT IN migrations/ (auto-applied):
-- The migration runner globs migrations/*.sql at API startup. If 021 ran in the
-- same deploy that introduces the hash/enc-reading code, a rolling deploy would
-- drop `key` while pre-019 pods are still doing `WHERE key = $1` -> auth outage.
-- So 021 is applied as a SEPARATE step AFTER the 019/020/020b deploy is fully
-- rolled out (zero old pods) and `backfillEncryptedSecrets` has confirmed every
-- jwt_token/config row is enveloped.
--
-- HOW TO APPLY (operator runbook):
--   1. Confirm the new image (reads key_hash / *_enc) is fully rolled out.
--   2. Confirm backfill complete:
--        SELECT count(*) FROM licenses WHERE jwt_token <> '' AND jwt_token_enc IS NULL;   -- expect 0
--        SELECT count(*) FROM integration_configs WHERE config_enc IS NULL;               -- expect 0
--        SELECT count(*) FROM licenses WHERE key_hash IS NULL;                            -- expect 0
--   3. Move this file into migrations/ (or psql it directly) and run the migrate job.
--
-- Down: migrations/down/021_drop_plaintext_secrets_down.sql re-adds the columns
-- but the plaintext values are NOT recoverable (snapshot restore only, like 017).
--
-- Idempotent.

ALTER TABLE licenses            ALTER COLUMN key DROP NOT NULL;
UPDATE licenses                 SET key = NULL WHERE key IS NOT NULL;
DROP INDEX IF EXISTS idx_licenses_key;
ALTER TABLE licenses            DROP COLUMN IF EXISTS key;

ALTER TABLE licenses            DROP COLUMN IF EXISTS jwt_token;
ALTER TABLE integration_configs DROP COLUMN IF EXISTS config;
