-- 026_sarif_size_cap_not_valid_down.sql
--
-- Audit batch rank=34. Reverses 026 by restoring the pre-026 form of
-- the constraint: ADD CONSTRAINT … CHECK (…) (no NOT VALID), which
-- matches migration 016's original behavior. This DOES take an ACCESS
-- EXCLUSIVE full-scan lock on sarif_reports as it validates every
-- existing row — only run after rolling the API to a pre-026 image,
-- and only during a low-traffic window.
--
-- If migration 027 (VALIDATE) already committed, the constraint is
-- already in the VALID state from Postgres's perspective. This DOWN is
-- still a safe operation — DROP + re-ADD lands the same final
-- catalog state — but it is wasteful because Postgres re-scans the
-- table for proof that has already been recorded. Prefer just leaving
-- 026 + 027 in place unless 026 itself is the bug under rollback.

ALTER TABLE sarif_reports
    DROP CONSTRAINT IF EXISTS sarif_reports_raw_report_size_cap;

ALTER TABLE sarif_reports
    ADD CONSTRAINT sarif_reports_raw_report_size_cap
        CHECK (pg_column_size(raw_report) < 52428800);
