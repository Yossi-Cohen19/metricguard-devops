-- Down for 031_integration_last_alert_at.sql
--
-- Drops the last_alert_at heartbeat column. NULL rows persist losslessly;
-- non-NULL rows lose the most-recent-fire timestamp and the
-- IntegrationLastFired widget reverts to "Never" until forward 031 is
-- re-applied. Restore from RDS PITR if the historical wall-clock values
-- must be recovered.

ALTER TABLE integration_configs DROP COLUMN IF EXISTS last_alert_at;
