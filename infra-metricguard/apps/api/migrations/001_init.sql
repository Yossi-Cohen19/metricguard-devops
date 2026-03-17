-- ============================================================================
-- MetricGuard v3 — Initial Schema
-- Multi-tenant ready: org_id on all tables, RLS policies added later.
-- ============================================================================

-- Licenses table
CREATE TABLE IF NOT EXISTS licenses (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    key        TEXT NOT NULL UNIQUE,
    org_id     TEXT NOT NULL,
    tier       TEXT NOT NULL DEFAULT 'pro' CHECK (tier IN ('pro', 'enterprise')),
    expires_at TIMESTAMPTZ NOT NULL,
    active     BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_licenses_key ON licenses (key);
CREATE INDEX idx_licenses_org_id ON licenses (org_id);

-- SARIF reports table
CREATE TABLE IF NOT EXISTS sarif_reports (
    id          UUID PRIMARY KEY,
    org_id      TEXT NOT NULL,
    repository  TEXT NOT NULL,
    commit_sha  TEXT NOT NULL DEFAULT '',
    branch      TEXT NOT NULL DEFAULT '',
    tool_name   TEXT NOT NULL DEFAULT 'metricguard',
    raw_report  JSONB NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_sarif_org_id ON sarif_reports (org_id);
CREATE INDEX idx_sarif_repo ON sarif_reports (org_id, repository);
CREATE INDEX idx_sarif_created ON sarif_reports (org_id, created_at DESC);
