-- 029_finding_fix_effort.sql
--
-- rank=49 (R934-followup infra-metricguard audit, MEDIUM).
--
-- Add fix_effort TEXT to findings so the /overview Quick Wins ROI ranking
-- has the column the dashboard already reads. Pre-rank=49 the SARIF parser
-- never extracted properties.metricguard.fix_effort and the FindingSummary
-- model lacked the field, so every dashboard ROI calculation collapsed to
-- the default 'Med' bucket — no actual prioritization.
--
-- Empty string means "scanner did not declare an effort" (back-compat for
-- pre-rank=49 rows). Allowed values map 1:1 to the scanner's emitted
-- buckets: 'low', 'medium', 'high'. The dashboard treats anything outside
-- this set as 'medium'.
--
-- Idempotent and back-compat — re-runs as a no-op on a clean DB. Empty
-- default makes the ALTER metadata-only on every existing row.

ALTER TABLE findings
    ADD COLUMN IF NOT EXISTS fix_effort TEXT NOT NULL DEFAULT '';
