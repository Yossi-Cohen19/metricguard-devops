-- 015_baselines_unique.sql
--
-- G4 Issue 17 (P2) — baselines table accumulates stale rows.
--
-- `baseline.go::Upload` blindly INSERTs every call. `loadBaseline` reads
-- the most recent row via `ORDER BY created_at DESC LIMIT 1` — older
-- rows are dead weight for the same (org_id, repository, branch). A
-- customer pushing one baseline per day per repo over a year leaves 365
-- never-read rows behind.
--
-- Fix: dedup historical duplicates (keep the newest per triple), add
-- UNIQUE constraint, and let the handler switch to ON CONFLICT DO
-- UPDATE so subsequent uploads overwrite rather than append.
--
-- Idempotent and back-compat — re-runs as a no-op on a clean DB.

-- Deduplicate first. Keep the most-recently-created row per
-- (org_id, repository, branch) and drop older copies. Newest wins —
-- the live read path already picks the newest, so older rows would
-- never have been read again anyway.
DELETE FROM baselines a
    USING baselines b
    WHERE a.org_id = b.org_id
      AND a.repository = b.repository
      AND a.branch = b.branch
      AND a.created_at < b.created_at;

ALTER TABLE baselines
    DROP CONSTRAINT IF EXISTS baselines_org_repo_branch_unique;
ALTER TABLE baselines
    ADD CONSTRAINT baselines_org_repo_branch_unique
        UNIQUE (org_id, repository, branch);
