-- 030_lcfl_otel_providers.sql
--
-- Wave-2.5 OTel Live API — extends the integration_configs.provider
-- CHECK constraint to allow the four new vendor keys ('mimir', 'tempo',
-- 'signoz', 'otel'). The first three are the new live-provider classes
-- (engines/live_providers/{mimir,tempo,signoz}.py); 'otel' is the
-- router pseudo-vendor that selects a downstream backend via the
-- MG_OTEL_BACKEND env-var override (engines/lcfl/provider_router.py).
--
-- Pre-Wave-2.5 the constraint accepted:
--     'jira', 'slack', 'teams',                              -- pre-LCFL
--     'prometheus', 'datadog', 'cloudwatch', 'gcp', 'azure'  -- Wave-2 LCFL
--
-- This migration extends the CHECK constraint so the four new vendor
-- strings are accepted at the schema layer. Per-tenant credential
-- storage via the dashboard Settings page is NOT delivered in this
-- migration — the integrations.go handler is still jira/slack-only at
-- Wave-2 parity, and the dashboard form for LCFL providers is a
-- separate Wave-3 SaaS feature. Until Wave-3 ships, customers
-- configure these providers via scanner-side env vars
-- (MG_MIMIR_*, MG_TEMPO_*, MG_SIGNOZ_*, MG_OTEL_BACKEND) — see
-- README "Live API providers (Enterprise)" + the public /docs page.
-- The integration_configs.config_enc BYTEA column (added in 020) is
-- ready to receive the encrypted credential material when the Wave-3
-- handler lands; no schema change needed beyond this CHECK relaxation.
--
-- Plan ref: prompts/wave2_5_otel_live_api_handover.md §4.10 + Yossi
-- decision D4 (2026-06-04): include the migration in the same PR as
-- the scanner-side changes rather than deferring to a follow-up.
--
-- Migration sequence: 024_lcfl_provider_configs.sql added the first
-- five LCFL vendor keys; this is the additive Wave-2.5 follow-up. Both
-- migrations key off the same constraint name
-- (integration_configs_provider_check) so DROP+CREATE is the correct
-- shape — Postgres has no ALTER CHECK CONSTRAINT.

ALTER TABLE integration_configs DROP CONSTRAINT IF EXISTS integration_configs_provider_check;

ALTER TABLE integration_configs
    ADD CONSTRAINT integration_configs_provider_check
    CHECK (provider IN (
        -- Pre-LCFL integration types.
        'jira',
        'slack',
        'teams',
        -- Wave-2 LCFL provider keys (added in 024).
        'prometheus',
        'datadog',
        'cloudwatch',
        'gcp',
        'azure',
        -- Wave-2.5 OTel-routed provider keys (NEW). Short forms match
        -- metricguard.engines.lcfl.LCFL_PROVIDER_PRECEDENCE and the
        -- short-form keys returned by build_cardinality_providers().
        'mimir',
        'tempo',
        'signoz',
        -- Router pseudo-vendor: a customer can store a single 'otel'
        -- integration row whose config_enc carries MG_OTEL_BACKEND +
        -- credentials for the selected downstream. The scanner-side
        -- provider router resolves the backend at scan time.
        'otel'
    ));
