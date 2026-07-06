-- 039_org_settings.sql
--
-- Lane 37: per-organisation display-time scale profile. Scanner output remains
-- unchanged; the dashboard uses this JSONB profile to recompute displayed cost
-- estimates from persisted impact provenance.

CREATE TABLE IF NOT EXISTS org_settings (
    org_id        TEXT PRIMARY KEY REFERENCES orgs(org_id) ON DELETE CASCADE,
    scale_profile JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by    TEXT NOT NULL DEFAULT ''
);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'org_settings_scale_profile_object'
          AND conrelid = 'org_settings'::regclass
    ) THEN
        ALTER TABLE org_settings
            ADD CONSTRAINT org_settings_scale_profile_object
            CHECK (jsonb_typeof(scale_profile) = 'object');
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_org_settings_updated_at
    ON org_settings (updated_at DESC);

DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'metricguard_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON org_settings TO metricguard_app;
    END IF;
END $$;

ALTER TABLE org_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_settings_org_isolation ON org_settings;
CREATE POLICY org_settings_org_isolation ON org_settings
    USING (org_id = current_setting('app.org_id', true))
    WITH CHECK (org_id = current_setting('app.org_id', true));
