-- 048_lcfl_status_widen_check.sql
--
-- Widen the `findings.lcfl_status` CHECK constraint from the original
-- 5-member LcflStatus enum (migration 023) to the current 10 members.
--
-- WHY THIS IS URGENT, NOT COSMETIC
--
-- The LCFL safety lane split the old coarse statuses into honest ones. The
-- scanner can now emit five values that migration 023's CHECK rejects:
--
--     OBSERVED_GRAY_ZONE        cardinality between the bounded and
--                               unbounded thresholds — real data, no verdict
--     NO_DATA                   provider answered, series does not exist
--     METRIC_NAME_UNRESOLVED    no queryable series name; no request issued
--     PROVIDER_AUTH_FAILED      401/403 — distinct from "backend down"
--     PROVIDER_ERROR            unexpected exception escaped the provider
--
-- `sarif_exporter.py` emits any status outside {None, NOT_QUERIED,
-- TIER_DISABLED}, so all five reach the wire. `parser.insertFinding` coerces
-- only the empty string to NULL — there is no allowlist — and `Parse()`
-- returns the insert error, which aborts the single enclosing transaction.
--
-- So ONE offending row rejects the ENTIRE SARIF upload, not just that row.
--
-- And `NO_DATA` is the MODAL outcome for a shift-left scanner: the code being
-- scanned has not shipped yet, so the series does not exist in the live
-- backend. The first LCFL-enabled `--upload` would therefore have failed.
--
-- WIDENING IS SAFE FOR EXISTING ROWS
--
-- The new set is a strict superset of the old one, so no stored row can
-- violate the replacement constraint. `NOT VALID` + `VALIDATE CONSTRAINT` is
-- used anyway so the brief ACCESS EXCLUSIVE lock does not block dashboard
-- reads on a large `findings` table: ADD ... NOT VALID takes the exclusive
-- lock only long enough to record the constraint, and VALIDATE then scans
-- under SHARE UPDATE EXCLUSIVE, which readers and writers do not contend on.
-- NOT VALID still enforces the constraint on every subsequent INSERT/UPDATE,
-- so there is no window in which a bad value can land.
--
-- Migration 023 created the constraint inline on ADD COLUMN, so Postgres
-- auto-named it `findings_lcfl_status_check`. The DO block drops whatever
-- CHECK constraints actually reference the column rather than trusting that
-- name, so a hand-renamed constraint in any environment cannot survive and
-- silently keep rejecting the new values.

DO $$
DECLARE
    conname_row text;
BEGIN
    FOR conname_row IN
        SELECT con.conname
        FROM pg_constraint con
        JOIN pg_class rel ON rel.oid = con.conrelid
        JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
        WHERE rel.relname = 'findings'
          AND nsp.nspname = current_schema()
          AND con.contype = 'c'
          AND pg_get_constraintdef(con.oid) ILIKE '%lcfl_status%'
    LOOP
        EXECUTE format('ALTER TABLE findings DROP CONSTRAINT %I', conname_row);
    END LOOP;
END $$;

ALTER TABLE findings
    ADD CONSTRAINT findings_lcfl_status_check
    CHECK (lcfl_status IS NULL OR lcfl_status IN (
        'NOT_QUERIED',
        'OBSERVED_BOUNDED',
        'OBSERVED_GRAY_ZONE',
        'OBSERVED_UNBOUNDED',
        'NO_DATA',
        'METRIC_NAME_UNRESOLVED',
        'PROVIDER_AUTH_FAILED',
        'PROVIDER_UNAVAILABLE',
        'PROVIDER_ERROR',
        'TIER_DISABLED'
    )) NOT VALID;

ALTER TABLE findings VALIDATE CONSTRAINT findings_lcfl_status_check;
