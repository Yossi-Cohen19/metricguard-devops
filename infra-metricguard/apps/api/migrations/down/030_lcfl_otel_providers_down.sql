-- Down for 030_lcfl_otel_providers.sql
--
-- Tightens integration_configs.provider_check back to the post-024
-- allowlist (no 'mimir' / 'tempo' / 'signoz' / 'otel'). The CHECK will
-- FAIL to apply if any rows with the new Wave-2.5 vendor keys exist
-- — operator must DELETE those rows BEFORE running this DOWN:
--
--   BEGIN;
--     DELETE FROM integration_configs WHERE provider IN
--       ('mimir', 'tempo', 'signoz', 'otel');
--     \i 030_lcfl_otel_providers_down.sql
--   COMMIT;
--
-- The Wave-2.5 customer config is lost — restore from RDS PITR if the
-- per-tenant LCFL credentials must be recovered.

ALTER TABLE integration_configs DROP CONSTRAINT IF EXISTS integration_configs_provider_check;

ALTER TABLE integration_configs
    ADD CONSTRAINT integration_configs_provider_check
    CHECK (provider IN (
        'jira',
        'slack',
        'teams',
        'prometheus',
        'datadog',
        'cloudwatch',
        'gcp',
        'azure'
    ));
