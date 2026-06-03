-- Down for 024_lcfl_provider_configs.sql
--
-- Tightens integration_configs.provider_check back to the pre-Wave-2
-- allowlist {'jira', 'slack', 'teams'}. The CHECK will FAIL to apply if
-- any rows with the new vendor keys ('prometheus', 'datadog',
-- 'cloudwatch', 'gcp', 'azure') exist — operator must DELETE those rows
-- BEFORE running this DOWN. The caller should:
--
--   BEGIN;
--     DELETE FROM integration_configs WHERE provider IN
--       ('prometheus', 'datadog', 'cloudwatch', 'gcp', 'azure');
--     \i 024_lcfl_provider_configs_down.sql
--   COMMIT;
--
-- The Wave-2 customer config is lost — restore from RDS PITR if the
-- per-tenant LCFL credentials must be recovered.

ALTER TABLE integration_configs DROP CONSTRAINT IF EXISTS integration_configs_provider_check;

ALTER TABLE integration_configs
    ADD CONSTRAINT integration_configs_provider_check
    CHECK (provider IN ('jira', 'slack', 'teams'));
