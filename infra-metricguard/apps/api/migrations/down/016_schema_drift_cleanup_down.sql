-- DOWN for 016_schema_drift_cleanup.sql
--
-- Reverses the eight forward changes in dependency order. Drop the
-- updated_at columns last (the triggers depend on them).
--
-- API binary MUST be rolled back to a pre-016 image BEFORE this DOWN
-- runs — the parser writes `engine_commit` into the INSERT column
-- list and will fail if the column is missing.

-- ---------------------------------------------------------------
-- Issue 21: restore the older two-step tier check
-- ---------------------------------------------------------------
ALTER TABLE licenses
    DROP CONSTRAINT IF EXISTS licenses_tier_check;
ALTER TABLE licenses
    ADD CONSTRAINT licenses_tier_check
        CHECK (tier IN ('free', 'pro', 'enterprise', 'credits'));

-- ---------------------------------------------------------------
-- Issue 18 + 20: drop GIN indexes
-- ---------------------------------------------------------------
DROP INDEX IF EXISTS idx_integration_configs_config_gin;
DROP INDEX IF EXISTS idx_policy_results_violations_gin;

-- ---------------------------------------------------------------
-- Issue 16: drop updated_at triggers + columns + helper function
-- ---------------------------------------------------------------
DO $$
DECLARE
    tbl TEXT;
    tables TEXT[] := ARRAY[
        'licenses', 'sarif_reports', 'findings', 'teams',
        'baselines', 'policy_results'
    ];
BEGIN
    FOREACH tbl IN ARRAY tables LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON %I', tbl, tbl);
        EXECUTE format('ALTER TABLE %I DROP COLUMN IF EXISTS updated_at', tbl);
    END LOOP;
END $$;

DROP FUNCTION IF EXISTS set_updated_at_now();

-- ---------------------------------------------------------------
-- Issue 15: relax NOT NULL on cost / cardinality columns
-- ---------------------------------------------------------------
ALTER TABLE findings
    ALTER COLUMN estimated_monthly_cost DROP NOT NULL,
    ALTER COLUMN metric_cardinality DROP NOT NULL;

-- ---------------------------------------------------------------
-- Issue 13: drop raw_report size cap
-- ---------------------------------------------------------------
ALTER TABLE sarif_reports
    DROP CONSTRAINT IF EXISTS sarif_reports_raw_report_size_cap;

-- ---------------------------------------------------------------
-- Issue 11: drop engine_commit column
-- ---------------------------------------------------------------
ALTER TABLE findings
    DROP COLUMN IF EXISTS engine_commit;
