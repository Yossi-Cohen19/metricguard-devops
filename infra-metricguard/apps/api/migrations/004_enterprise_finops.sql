-- ============================================================================
-- MetricGuard v3 — Enterprise FinOps: Teams, Baselines, Policies, Finding Enrichment
-- ============================================================================

-- Teams table (auto-upserted from CODEOWNERS during SARIF parsing)
CREATE TABLE IF NOT EXISTS teams (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id          TEXT NOT NULL,
    name            TEXT NOT NULL,           -- "@platform-team" from CODEOWNERS
    display_name    TEXT DEFAULT '',          -- "Platform Team" (optional)
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(org_id, name)
);

CREATE INDEX IF NOT EXISTS idx_teams_org ON teams (org_id);

-- Baselines table (fingerprint snapshots for suppression)
CREATE TABLE IF NOT EXISTS baselines (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id          TEXT NOT NULL,
    repository      TEXT NOT NULL,
    branch          TEXT NOT NULL DEFAULT 'main',
    fingerprints    JSONB NOT NULL DEFAULT '[]',   -- array of fingerprint strings
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_baselines_org_repo ON baselines (org_id, repository, created_at DESC);

-- Policy evaluation results (per-scan)
CREATE TABLE IF NOT EXISTS policy_results (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    report_id       UUID NOT NULL REFERENCES sarif_reports(id) ON DELETE CASCADE,
    org_id          TEXT NOT NULL,
    policy_hash     TEXT DEFAULT '',                -- SHA256 of policy file
    passed          BOOLEAN NOT NULL DEFAULT true,
    violations      JSONB NOT NULL DEFAULT '[]',    -- array of violation objects
    evaluated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_policy_results_org ON policy_results (org_id, evaluated_at DESC);
CREATE INDEX IF NOT EXISTS idx_policy_results_report ON policy_results (report_id);

-- Enrich findings table with enterprise fields
ALTER TABLE findings ADD COLUMN IF NOT EXISTS fingerprint TEXT DEFAULT '';
ALTER TABLE findings ADD COLUMN IF NOT EXISTS owner TEXT DEFAULT '';
ALTER TABLE findings ADD COLUMN IF NOT EXISTS suppression_reason TEXT DEFAULT '';
ALTER TABLE findings ADD COLUMN IF NOT EXISTS label_name TEXT DEFAULT '';
ALTER TABLE findings ADD COLUMN IF NOT EXISTS metric_name TEXT DEFAULT '';
ALTER TABLE findings ADD COLUMN IF NOT EXISTS scan_tier TEXT DEFAULT '';
ALTER TABLE findings ADD COLUMN IF NOT EXISTS category TEXT DEFAULT '';

-- Performance indexes on new columns
CREATE INDEX IF NOT EXISTS idx_findings_fingerprint ON findings (fingerprint) WHERE fingerprint != '';
CREATE INDEX IF NOT EXISTS idx_findings_owner ON findings (org_id, owner) WHERE owner != '';
CREATE INDEX IF NOT EXISTS idx_findings_org_report ON findings (org_id, report_id);
