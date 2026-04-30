-- 010_scan_errors.sql
-- Persist scan-pipeline failures so the founder dashboard can show recent
-- broken uploads (decode failure, parse failure, payload too large, etc.)
-- without grepping pod logs. Capped retention via a periodic prune (out of
-- scope for the migration).

CREATE TABLE IF NOT EXISTS scan_errors (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id        TEXT NOT NULL,
    repository    TEXT NOT NULL DEFAULT '',
    error_type    TEXT NOT NULL CHECK (error_type IN (
                      'decode',
                      'payload_too_large',
                      'missing_fields',
                      'storage',
                      'parse',
                      'other'
                  )),
    error_message TEXT NOT NULL DEFAULT '',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scan_errors_recent
    ON scan_errors (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scan_errors_org
    ON scan_errors (org_id, created_at DESC);
