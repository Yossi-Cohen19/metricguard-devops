-- Down for 023_lcfl_finding_fields.sql
--
-- Drops the Wave-2 LCFL sidecar columns + idx_findings_lcfl_status. NULL
-- rows on the columns persist losslessly; non-NULL rows lose the
-- observed-cardinality bag and the dashboard filter chip stops working
-- until forward 023 is re-applied. Restore from RDS PITR if the
-- non-NULL bag values must be recovered.

DROP INDEX IF EXISTS idx_findings_lcfl_status;
ALTER TABLE findings DROP COLUMN IF EXISTS lcfl_status;
ALTER TABLE findings DROP COLUMN IF EXISTS observed_provider;
ALTER TABLE findings DROP COLUMN IF EXISTS observed_window;
ALTER TABLE findings DROP COLUMN IF EXISTS observed_cardinality;
