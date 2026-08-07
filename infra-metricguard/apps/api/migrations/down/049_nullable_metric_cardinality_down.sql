-- Revert 049: restore the migration-016 NOT NULL DEFAULT 0 contract.
-- Collapses withheld (NULL) rows back to 0 — lossy by design, mirroring the
-- pre-049 conflation.

UPDATE findings
    SET metric_cardinality = 0
    WHERE metric_cardinality IS NULL;

ALTER TABLE findings
    ALTER COLUMN metric_cardinality SET DEFAULT 0,
    ALTER COLUMN metric_cardinality SET NOT NULL;
