-- Down for 039_org_settings.sql

DROP POLICY IF EXISTS org_settings_org_isolation ON org_settings;
ALTER TABLE IF EXISTS org_settings NO FORCE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS org_settings DISABLE ROW LEVEL SECURITY;
DROP INDEX IF EXISTS idx_org_settings_updated_at;
DROP TABLE IF EXISTS org_settings;
