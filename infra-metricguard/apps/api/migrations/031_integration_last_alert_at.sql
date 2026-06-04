-- 031_integration_last_alert_at.sql
--
-- Plan 4 Phase 3 Inc 11.5 — last-fired heartbeat for per-org Slack/Jira
-- integrations.
--
-- Adds a nullable TIMESTAMPTZ column to integration_configs that records
-- the wall-clock time the most recent alert was dispatched through that
-- integration (Slack scan summary, Jira auto-created issue, or the
-- Settings "Send test alert" button). The Frontend SettingsIntegrationCard
-- IntegrationLastFired SWR widget reads this via
-- GET /api/v1/integrations/{provider}/last and renders "Last fired 12m
-- ago" / "Never" so customers can confirm their integration is actually
-- delivering without grepping Slack channel history.
--
-- NULL = never fired (default for every existing row, and for every new
-- integration_configs row created via the Settings PUT before the first
-- real alert dispatches). Backwards-compatible.
--
-- Frontend proxy graceful-degrades to "Never" on 404 (no row), so the
-- migration + handler can land in any order — but this migration MUST
-- ship before /api/v1/integrations/{provider}/last starts returning
-- data, or every read would 500 on the missing column.
--
-- Idempotent and back-compat — re-runs as a no-op on a clean DB.

ALTER TABLE integration_configs
    ADD COLUMN IF NOT EXISTS last_alert_at TIMESTAMPTZ;
