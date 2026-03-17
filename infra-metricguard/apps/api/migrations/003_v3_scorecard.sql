-- ============================================================================
-- MetricGuard v3 — Scorecard Enrichment & Findings Detail
-- ============================================================================

-- Enriched findings table (parsed from SARIF + v3 engine metadata)
CREATE TABLE IF NOT EXISTS findings (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    report_id       UUID NOT NULL REFERENCES sarif_reports(id) ON DELETE CASCADE,
    org_id          TEXT NOT NULL,
    rule_id         TEXT NOT NULL,
    severity        TEXT NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low', 'info')),
    message         TEXT NOT NULL DEFAULT '',
    repository      TEXT NOT NULL,
    file_path       TEXT NOT NULL DEFAULT '',
    start_line      INTEGER NOT NULL DEFAULT 0,
    end_line        INTEGER NOT NULL DEFAULT 0,

    -- v3 Scorecard fields
    confidence      REAL NOT NULL DEFAULT 0.0 CHECK (confidence >= 0 AND confidence <= 1),
    is_true_positive BOOLEAN,
    engine_name     TEXT NOT NULL DEFAULT 'metricguard-v3',
    engine_version  TEXT NOT NULL DEFAULT '',
    dfa_trace       JSONB,

    -- Remediation
    code_before     TEXT NOT NULL DEFAULT '',
    code_after      TEXT NOT NULL DEFAULT '',
    remediation_hint TEXT NOT NULL DEFAULT '',

    -- FinOps impact
    estimated_monthly_cost NUMERIC(12,2) DEFAULT 0,
    metric_cardinality     INTEGER DEFAULT 0,

    -- Status
    status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'suppressed', 'false_positive')),
    jira_issue_key  TEXT DEFAULT '',

    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at     TIMESTAMPTZ
);

-- Performance indexes
CREATE INDEX idx_findings_org_id ON findings (org_id);
CREATE INDEX idx_findings_org_repo ON findings (org_id, repository);
CREATE INDEX idx_findings_org_severity ON findings (org_id, severity);
CREATE INDEX idx_findings_org_created ON findings (org_id, created_at DESC);
CREATE INDEX idx_findings_report ON findings (report_id);
CREATE INDEX idx_findings_status ON findings (org_id, status);

-- Add performance index on sarif_reports
CREATE INDEX IF NOT EXISTS idx_sarif_org_created ON sarif_reports (org_id, created_at DESC);
