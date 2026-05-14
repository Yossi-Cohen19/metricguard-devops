-- DOWN for 017_sarif_retention_drop_scan_limit.sql
--
-- PARTIAL: dropping a column is one-way for the column data — this
-- DOWN re-adds `licenses.scan_limit` with DEFAULT 0, matching the
-- value onboarding.go + billing.go used to write. Pre-drop per-row
-- values are NOT recoverable here; restore from RDS snapshot if
-- needed.
--
-- The sweepSarifRetention goroutine MUST be removed from the API
-- binary BEFORE this DOWN runs — otherwise it panics on the missing
-- column. Roll back the API to a pre-017 image first.

DROP INDEX IF EXISTS idx_sarif_reports_retain_until;

ALTER TABLE sarif_reports
    DROP COLUMN IF EXISTS retain_until;

ALTER TABLE licenses
    ADD COLUMN IF NOT EXISTS scan_limit INTEGER NOT NULL DEFAULT 0;
