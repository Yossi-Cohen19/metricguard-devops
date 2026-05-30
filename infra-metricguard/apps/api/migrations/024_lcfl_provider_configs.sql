-- 024_lcfl_provider_configs.sql
--
-- Wave-2 LCFL (Live Cardinality Feedback Loop) — extends the
-- integration_configs CHECK constraint to allow the five LCFL provider
-- vendor keys ('prometheus', 'datadog', 'cloudwatch', 'gcp', 'azure').
-- Pre-002 the constraint accepted ('jira', 'slack', 'teams') only;
-- this is the SaaS-side prerequisite for Item 9 (per-tenant LCFL
-- credentials) so an Enterprise customer can connect their telemetry
-- vendor via the dashboard Settings page without rolling a new table.
--
-- config_enc BYTEA (added by 020_encrypt_jwt_and_integration_secrets.sql)
-- already provides the at-rest encryption for sensitive credential
-- fields (api keys, OAuth client secrets, SigV4 keys); LCFL reuses it
-- without schema change. The new vendor keys land under the same
-- (org_id, provider) uniqueness guarantee already enforced by the
-- table.
--
-- Plan ref: prompts/post_r923/wave2/wave2_lcfl_claude_prompt.md §3
-- Item 9 + §7 Commit 7 (Item 9 first half — CHECK relaxation only).
-- The integration handlers that read these rows back via the
-- LiveProviderDispatcher land in a follow-up sprint; this migration
-- unblocks the schema.

ALTER TABLE integration_configs DROP CONSTRAINT IF EXISTS integration_configs_provider_check;

ALTER TABLE integration_configs
    ADD CONSTRAINT integration_configs_provider_check
    CHECK (provider IN (
        'jira',
        'slack',
        'teams',
        -- Wave-2 LCFL provider keys (short forms — match
        -- metricguard.engines.lcfl.LCFL_PROVIDER_PRECEDENCE).
        'prometheus',
        'datadog',
        'cloudwatch',
        'gcp',
        'azure'
    ));
