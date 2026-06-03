-- 027_validate_sarif_size_cap_down.sql
--
-- Audit batch rank=34. PostgreSQL has no `ALTER TABLE … INVALIDATE
-- CONSTRAINT` statement: the inverse of VALIDATE is to drop the
-- constraint and re-add it in the NOT VALID form. This is what 026
-- already produces, so the DOWN is effectively "re-run 026" — DROP +
-- re-ADD as NOT VALID. The catalog ends up in the same state 026
-- left it in, with constraint validation off again.

ALTER TABLE sarif_reports
    DROP CONSTRAINT IF EXISTS sarif_reports_raw_report_size_cap;

ALTER TABLE sarif_reports
    ADD CONSTRAINT sarif_reports_raw_report_size_cap
        CHECK (pg_column_size(raw_report) < 52428800) NOT VALID;
