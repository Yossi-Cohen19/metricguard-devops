-- DOWN for 015_baselines_unique.sql
--
-- Drops the UNIQUE constraint. baseline.go's Upload handler uses
-- ON CONFLICT (org_id, repository, branch) DO UPDATE — that path is
-- still valid without the explicit UNIQUE because the corresponding
-- index column tuple is recognised by the planner — wait, actually
-- the ON CONFLICT requires either the explicit constraint name or a
-- column list that matches a unique index/constraint. Without it the
-- INSERT fails. Roll back the baseline.go handler to its pre-015
-- always-INSERT shape BEFORE applying this DOWN.

ALTER TABLE baselines
    DROP CONSTRAINT IF EXISTS baselines_org_repo_branch_unique;
