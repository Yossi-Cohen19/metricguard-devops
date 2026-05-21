-- down/020c_relax_key_constraints_down.sql
--
-- Reverse of 020c. Re-adds the UNIQUE index on key. NOTE: it does NOT restore
-- NOT NULL — by the time 020c has run, the startup backfill has set key = NULL on
-- every row, so re-adding NOT NULL would fail. Restoring the plaintext key values
-- is snapshot-only (like down/017). Re-add the unique index only if rolling back
-- before the backfill emptied the column.
--
-- Run order: roll the API back to a pre-020c image FIRST.
--
-- Idempotent.

CREATE UNIQUE INDEX IF NOT EXISTS idx_licenses_key ON licenses (key) WHERE key IS NOT NULL;
