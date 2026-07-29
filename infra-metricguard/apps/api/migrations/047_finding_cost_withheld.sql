-- 047_finding_cost_withheld.sql
--
-- Record that a finding's monthly cost estimate was deliberately WITHHELD by
-- the scanner (SARIF `properties.metricguard.economic_impact
-- .estimated_monthly_cost` emitted as JSON null).
--
-- `findings.estimated_monthly_cost` is NUMERIC(12,2) NOT NULL DEFAULT 0
-- (migration 016), so a withheld estimate lands in the table as a real 0.00 —
-- byte-identical to a finding the engine genuinely priced at zero dollars.
-- That conflation is the whole reason for this column: the number stays 0,
-- and this flag says whether that 0 means "no cost" or "no estimate".
--
-- Nullable and additive: every finding ingested from an older payload keeps
-- NULL, which means "the producer did not state whether cost was withheld",
-- NOT "false". Readers must render NULL as unknown rather than defaulting it.

ALTER TABLE findings
    ADD COLUMN IF NOT EXISTS cost_withheld BOOLEAN;
