-- 027_validate_sarif_size_cap.sql
--
-- Audit batch rank=34 (R934-followup infra-metricguard audit, HIGH).
-- Yossi 2026-06-03 — option B (forward-only).
--
-- VALIDATE the sarif_reports_raw_report_size_cap CHECK constraint that
-- migration 026 added with NOT VALID. ALTER TABLE … VALIDATE
-- CONSTRAINT takes SHARE UPDATE EXCLUSIVE — readers AND writers
-- continue, so SARIF uploads keep flowing. Postgres scans the table
-- once and, if every row satisfies the predicate (pg_column_size(raw_report) < 50 MiB),
-- flips the constraint to VALID. If any existing row exceeds the cap,
-- the migration FAILS LOUDLY with the offending ctid; the operator
-- decides whether to delete the row or raise the cap rather than the
-- API silently 500ing on its next read of that row.
--
-- This statement is a single ALTER, which the default tx-wrapped
-- runner path handles fine — no need for the new
-- `-- metricguard:no-transaction` marker. We do not split the scan
-- because VALIDATE is one logical unit and re-running on an already-
-- valid constraint is a metadata no-op.

ALTER TABLE sarif_reports
    VALIDATE CONSTRAINT sarif_reports_raw_report_size_cap;
