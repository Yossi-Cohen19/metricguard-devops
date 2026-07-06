ALTER TABLE findings
    DROP COLUMN IF EXISTS impact_risk_description,
    DROP COLUMN IF EXISTS impact_pricing_model,
    DROP COLUMN IF EXISTS impact_pricing_source,
    DROP COLUMN IF EXISTS impact_unit_price_usd,
    DROP COLUMN IF EXISTS impact_platform,
    DROP COLUMN IF EXISTS impact_cardinality_source,
    DROP COLUMN IF EXISTS impact_assumption_source,
    DROP COLUMN IF EXISTS impact_cardinality_archetype,
    DROP COLUMN IF EXISTS assumed_cardinality;
