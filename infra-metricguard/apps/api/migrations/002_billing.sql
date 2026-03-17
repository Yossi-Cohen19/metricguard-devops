-- ============================================================================
-- MetricGuard v3 — Billing & Tier Tracking
-- ============================================================================

-- Add Stripe customer tracking to licenses
ALTER TABLE licenses
    ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT DEFAULT '',
    ADD COLUMN IF NOT EXISTS scan_count INTEGER DEFAULT 0,
    ADD COLUMN IF NOT EXISTS scan_limit INTEGER DEFAULT 10;

-- Update tier check to include 'free'
ALTER TABLE licenses DROP CONSTRAINT IF EXISTS licenses_tier_check;
ALTER TABLE licenses ADD CONSTRAINT licenses_tier_check
    CHECK (tier IN ('free', 'pro', 'enterprise'));

-- Integration configs per org
CREATE TABLE IF NOT EXISTS integration_configs (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id     TEXT NOT NULL,
    provider   TEXT NOT NULL CHECK (provider IN ('jira', 'slack', 'teams')),
    enabled    BOOLEAN NOT NULL DEFAULT false,
    config     JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (org_id, provider)
);

CREATE INDEX idx_integration_configs_org ON integration_configs (org_id);
