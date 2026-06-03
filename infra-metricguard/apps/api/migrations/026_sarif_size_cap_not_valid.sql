-- 026_sarif_size_cap_not_valid.sql
--
-- Audit batch rank=34 (R934-followup infra-metricguard audit, HIGH).
-- Yossi 2026-06-03 — option B (forward-only).
--
-- Migration 016 added `sarif_reports_raw_report_size_cap` as a regular
-- CHECK constraint. PostgreSQL VALIDATES every existing row at ADD time
-- under an ACCESS EXCLUSIVE lock — fine when the table is empty, but
-- once sarif_reports has tens of thousands of multi-MB JSONB rows, a
-- fresh boot (or re-apply on a restored backup) takes the table offline
-- for the length of the scan and the migrate Helm Job's 120-second
-- ceiling trips before the constraint lands.
--
-- This migration redeclares the constraint as NOT VALID. NOT VALID is a
-- metadata-only catalog change: the CHECK is enforced for every new
-- INSERT and UPDATE immediately (so the defence-in-depth guarantee
-- against MaxBytesReader drift is preserved), but PostgreSQL does NOT
-- scan existing rows. ADD CONSTRAINT … NOT VALID takes a brief
-- ACCESS EXCLUSIVE lock to update pg_constraint and releases it
-- straight away — milliseconds rather than minutes.
--
-- Migration 027 does the VALIDATE pass under SHARE UPDATE EXCLUSIVE so
-- SARIF uploads keep flowing. Run 027 during a low-traffic window or
-- with the manual backfill-Job pattern (see runbook).
--
-- DROP CONSTRAINT IF EXISTS makes this migration safe on any DB that
-- already applied 016 (its constraint is removed first, then re-added
-- in the cheaper NOT VALID form) AND on the fresh `helm install` path
-- where 016 just ran a second ago.

ALTER TABLE sarif_reports
    DROP CONSTRAINT IF EXISTS sarif_reports_raw_report_size_cap;

ALTER TABLE sarif_reports
    ADD CONSTRAINT sarif_reports_raw_report_size_cap
        CHECK (pg_column_size(raw_report) < 52428800) NOT VALID;
