-- 016_schema_drift_cleanup.sql
--
-- G4 schema-drift family — eight mechanical fixes that don't fit the
-- security or tenant-isolation buckets:
--
--   Issue 11: add `engine_commit` column on findings so a customer
--             support ticket can pin which scanner commit produced a
--             finding. CLI binaries pass it via SARIF properties; old
--             rows stay empty until the next upload overwrites them.
--   Issue 13: cap `sarif_reports.raw_report` at 50 MB (the request-body
--             cap the API already enforces) so a future bug that
--             bypasses MaxBytesReader cannot land a multi-GB blob.
--   Issue 15: make `findings.estimated_monthly_cost` and
--             `findings.metric_cardinality` NOT NULL DEFAULT 0 so the
--             pgx `float64`/`int` Scan path stops silently coercing
--             NULL to 0 (existing DEFAULT 0 means no row changes;
--             only the column shape tightens).
--   Issue 16: add `updated_at` columns + trigger on the seven
--             tenant-scoped tables that lacked them. The trigger
--             function is a plain plpgsql one-liner — moddatetime
--             extension is NOT guaranteed available on RDS.
--   Issue 18: GIN index on `policy_results.violations` for fast
--             admin "all rows with violation type X" lookups.
--   Issue 20: GIN index on `integration_configs.config` for the
--             admin "all orgs with Jira enabled" lookup.
--   Issue 21: replace the twice-redefined `licenses_tier_check`
--             constraint with a single canonical recreate so a
--             future tier addition has one place to update.
--
-- Idempotent and back-compat — re-runs as a no-op on a clean DB.

-- ---------------------------------------------------------------
-- Issue 11: engine_commit column
-- ---------------------------------------------------------------
ALTER TABLE findings
    ADD COLUMN IF NOT EXISTS engine_commit TEXT NOT NULL DEFAULT '';

-- ---------------------------------------------------------------
-- Issue 13: cap raw_report at 50 MB (post-TOAST on-disk size)
-- ---------------------------------------------------------------
-- pg_column_size returns the compressed on-disk size, which is what
-- actually bills against RDS storage. 50 MB is the request body cap
-- enforced at sarif.go's MaxBytesReader for PRO tier; the CHECK acts
-- as defence in depth if MaxBytesReader is ever bumped without DB
-- coordination.
ALTER TABLE sarif_reports
    DROP CONSTRAINT IF EXISTS sarif_reports_raw_report_size_cap;
ALTER TABLE sarif_reports
    ADD CONSTRAINT sarif_reports_raw_report_size_cap
        CHECK (pg_column_size(raw_report) < 52428800);

-- ---------------------------------------------------------------
-- Issue 15: tighten NOT NULL on findings cost / cardinality columns
-- ---------------------------------------------------------------
-- DEFAULT 0 has been there since 003_v3_scorecard.sql, so the data
-- shape is already 0-for-NULL. This just makes the column itself
-- reject future NULL writes, eliminating the silent NULL→0 coercion
-- at the pgx Scan boundary.
UPDATE findings
    SET estimated_monthly_cost = 0
    WHERE estimated_monthly_cost IS NULL;
UPDATE findings
    SET metric_cardinality = 0
    WHERE metric_cardinality IS NULL;

ALTER TABLE findings
    ALTER COLUMN estimated_monthly_cost SET NOT NULL,
    ALTER COLUMN estimated_monthly_cost SET DEFAULT 0,
    ALTER COLUMN metric_cardinality SET NOT NULL,
    ALTER COLUMN metric_cardinality SET DEFAULT 0;

-- ---------------------------------------------------------------
-- Issue 16: updated_at + BEFORE UPDATE trigger
-- ---------------------------------------------------------------
-- moddatetime contrib is NOT enabled on the RDS we ship to, so use a
-- plain plpgsql trigger that any standard PostgreSQL install honours.
CREATE OR REPLACE FUNCTION set_updated_at_now()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE
    tbl TEXT;
    tables TEXT[] := ARRAY[
        'licenses', 'sarif_reports', 'findings', 'teams',
        'baselines', 'policy_results'
    ];
BEGIN
    FOREACH tbl IN ARRAY tables LOOP
        EXECUTE format(
            'ALTER TABLE %I ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()',
            tbl
        );
        EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON %I', tbl, tbl);
        EXECUTE format(
            'CREATE TRIGGER trg_%I_updated_at
             BEFORE UPDATE ON %I
             FOR EACH ROW EXECUTE FUNCTION set_updated_at_now()',
            tbl, tbl
        );
    END LOOP;
END $$;

-- ---------------------------------------------------------------
-- Issue 18 + Issue 20: GIN indexes on free-form JSONB columns
-- ---------------------------------------------------------------
-- jsonb_path_ops gives smaller indexes that handle @> containment
-- (the common admin query shape).
CREATE INDEX IF NOT EXISTS idx_policy_results_violations_gin
    ON policy_results USING GIN (violations jsonb_path_ops);

CREATE INDEX IF NOT EXISTS idx_integration_configs_config_gin
    ON integration_configs USING GIN (config jsonb_path_ops);

-- ---------------------------------------------------------------
-- Issue 21: canonical tier CHECK constraint
-- ---------------------------------------------------------------
-- 002_billing.sql and 005_credits.sql both DROPped+ADDed the
-- constraint. Future additions should update this single canonical
-- recreate so the constraint history doesn't fan out further.
ALTER TABLE licenses
    DROP CONSTRAINT IF EXISTS licenses_tier_check;
ALTER TABLE licenses
    ADD CONSTRAINT licenses_tier_check
        CHECK (tier IN ('free', 'pro', 'enterprise', 'credits'));
