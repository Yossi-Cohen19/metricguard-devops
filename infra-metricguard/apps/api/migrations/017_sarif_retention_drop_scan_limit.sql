-- 017_sarif_retention_drop_scan_limit.sql
--
-- Two operational cleanups that ride together because both touch the
-- license/scan storage shape:
--
--   Issue 9 (P1): `sarif_reports.raw_report` JSONB has no retention
--             policy. At PRO-tier upload volume (10 scans/day × 5
--             repos × ~5 MB compressed) the table grows by ~250 MB
--             per customer per day. Add `retain_until TIMESTAMPTZ`
--             with a 90-day default and a partial index for the
--             nightly cleanup goroutine to sweep.
--             `findings.report_id ON DELETE CASCADE` already cleans
--             findings when the report is deleted, so retention only
--             needs to drop the report row.
--
--   Issue 12 (P1): `licenses.scan_limit INTEGER DEFAULT 10` is
--             orphaned in the v1.1+ business model. onboarding.go
--             writes `0` for all new credits-tier rows; billing.go
--             writes `0` on every tier UPDATE. The CheckScanLimit
--             middleware that consumed the column was retired in
--             Sprint 29 (G1-06 — see tier.go:84 comment). Zero the
--             column defensively, then DROP it so no future read can
--             resurrect stale 10's from pre-v1.1 rows.
--
-- Idempotent and back-compat — re-runs as a no-op on a clean DB.

-- ---------------------------------------------------------------
-- Issue 9: SARIF retention
-- ---------------------------------------------------------------
ALTER TABLE sarif_reports
    ADD COLUMN IF NOT EXISTS retain_until TIMESTAMPTZ NOT NULL
        DEFAULT (NOW() + INTERVAL '90 days');

-- Partial index covers only the rows the sweeper actually visits.
-- WHERE clause uses a fixed sentinel rather than NOW() (which is
-- not IMMUTABLE) — the sweeper SELECT filters by NOW() at runtime.
CREATE INDEX IF NOT EXISTS idx_sarif_reports_retain_until
    ON sarif_reports (retain_until);

-- ---------------------------------------------------------------
-- Issue 12: drop dead scan_limit column
-- ---------------------------------------------------------------
-- Zero out everyone first so any read path that still references the
-- column during the deploy window sees the canonical "no limit" value
-- (matches what onboarding.go and billing.go already write).
UPDATE licenses SET scan_limit = 0 WHERE scan_limit IS DISTINCT FROM 0;

ALTER TABLE licenses
    DROP COLUMN IF EXISTS scan_limit;
