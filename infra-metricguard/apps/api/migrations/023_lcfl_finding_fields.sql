-- 023_lcfl_finding_fields.sql
--
-- Wave-2 LCFL (Live Cardinality Feedback Loop) — adds the four
-- per-finding LCFL sidecar columns to the findings table so the
-- dashboard can surface the live observed cardinality alongside the
-- static estimate.
--
-- Populated from `properties.metricguard.lcfl.*` on the SARIF upload
-- path (parser/sarif.go). Pre-Wave-2 SARIF uploads omit the bag, so
-- pre-existing CLI builds insert NULL on each column and pre-022 rows
-- read as NULL — backward-compatible.
--
-- Plan ref: prompts/post_r923/wave2/wave2_lcfl_claude_prompt.md §3
-- Item 8 + §7 Commit 7. The classifier dispatch + reporter emission
-- side already shipped (Commits 5 & 6); this migration closes the
-- persistence gap for the dashboard / Frontend filter chip (Commit 8).

ALTER TABLE findings ADD COLUMN IF NOT EXISTS observed_cardinality BIGINT;
ALTER TABLE findings ADD COLUMN IF NOT EXISTS observed_window      TEXT;
ALTER TABLE findings ADD COLUMN IF NOT EXISTS observed_provider    TEXT;
-- Constrained to the 5-member LcflStatus enum from the scanner. Use a
-- partial CHECK that allows NULL (Wave-2 off) and the documented set
-- (Wave-2 on). Adding TIER_DISABLED here keeps the SaaS row honest if a
-- BASIC tenant uploads a SARIF stamped by a higher-tier scanner that
-- ran the LCFL pass and recorded its own gate decision.
ALTER TABLE findings ADD COLUMN IF NOT EXISTS lcfl_status TEXT
    CHECK (lcfl_status IS NULL OR lcfl_status IN (
        'NOT_QUERIED',
        'OBSERVED_BOUNDED',
        'OBSERVED_UNBOUNDED',
        'PROVIDER_UNAVAILABLE',
        'TIER_DISABLED'
    ));

-- Index on lcfl_status so the dashboard filter chip
-- (frontend/findings?lcfl_status=OBSERVED_UNBOUNDED) scales — typical
-- per-org row count is 5k-50k findings. NULL rows are common (Wave-2
-- off) so a partial index on non-NULL keeps the index small.
CREATE INDEX IF NOT EXISTS idx_findings_lcfl_status
    ON findings (org_id, lcfl_status)
    WHERE lcfl_status IS NOT NULL;
