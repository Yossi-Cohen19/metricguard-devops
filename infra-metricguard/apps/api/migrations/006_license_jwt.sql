-- 006_license_jwt.sql
-- Stores the signed Ed25519 JWT for each license. The CLI fetches this on
-- /api/v1/license/refresh and caches it at ~/.metricguard/license.jwt.
-- jwt_expires_at lets us proactively re-issue before the JWT lapses.

ALTER TABLE licenses
    ADD COLUMN IF NOT EXISTS jwt_token       TEXT        NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS jwt_expires_at  TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS legacy_key      BOOLEAN     NOT NULL DEFAULT false;

-- Mark every existing mg_pro_* row as legacy so the CLI can surface a
-- "please regenerate" warning while we honor old keys for 90 days.
UPDATE licenses SET legacy_key = true WHERE key LIKE 'mg_pro_%';

CREATE INDEX IF NOT EXISTS idx_licenses_jwt_expires
    ON licenses (jwt_expires_at) WHERE jwt_token != '';
