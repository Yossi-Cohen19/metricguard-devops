-- 018_jwt_revocation.sql
--
-- G4 Issue 14 (P1) — no JTI revocation table.
--
-- Every signed license JWT carries a unique `jti` claim
-- (`internal/license/jwt.go:190, 218`), but nothing persists which
-- jtis have been revoked. When a customer rotates their license
-- (regenerate, subscription.deleted, or after a leak) the OLD JWT
-- remains cryptographically valid until its `exp` — 30 days for
-- license tokens. A stolen CI runner keeps Enterprise access for up
-- to a month post-rotation.
--
-- Fix: track revoked jtis in a small table. The license validation
-- handler can reject a presented JWT whose jti is here. The CLI
-- pulls a "revoked since X" list lazily on each license refresh so
-- the offline-validation property is preserved with a bounded
-- staleness window.
--
-- Indexed on revoked_at so the "since=X" published-list endpoint can
-- range-scan instead of full-scan.
--
-- Idempotent and back-compat — re-runs as a no-op on a clean DB.

CREATE TABLE IF NOT EXISTS revoked_jwts (
    jti         TEXT        PRIMARY KEY,
    org_id      TEXT        NOT NULL,
    revoked_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    reason      TEXT        NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_revoked_jwts_revoked_at
    ON revoked_jwts (revoked_at);

CREATE INDEX IF NOT EXISTS idx_revoked_jwts_org
    ON revoked_jwts (org_id, revoked_at);
