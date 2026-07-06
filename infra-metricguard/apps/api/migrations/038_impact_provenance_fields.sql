-- Impact assumption provenance carried from SARIF to the dashboard.
-- Nullable/additive so previously uploaded reports remain valid.

ALTER TABLE findings
    ADD COLUMN IF NOT EXISTS assumed_cardinality INTEGER,
    ADD COLUMN IF NOT EXISTS impact_cardinality_archetype TEXT,
    ADD COLUMN IF NOT EXISTS impact_assumption_source TEXT,
    ADD COLUMN IF NOT EXISTS impact_cardinality_source TEXT,
    ADD COLUMN IF NOT EXISTS impact_platform TEXT,
    ADD COLUMN IF NOT EXISTS impact_unit_price_usd NUMERIC(12,6),
    ADD COLUMN IF NOT EXISTS impact_pricing_source TEXT,
    ADD COLUMN IF NOT EXISTS impact_pricing_model TEXT,
    ADD COLUMN IF NOT EXISTS impact_risk_description TEXT;
