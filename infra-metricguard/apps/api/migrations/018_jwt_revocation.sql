-- 018_jwt_revocation.sql
--
-- G4 Issue 14 (P1) — no JTI revocation table.
--
-- Scope note (rank=41 correction): this table closes the
-- /license/validate echo path ONLY. The paid surface (LicenseAuth on
-- /sarif/upload, /credits/*, /findings/*) revokes by rotating
-- licenses.key_hash — once the SHA256(old_key) no longer matches any
-- row, the old key cannot reach those routes regardless of whether its
-- JTI lands here. Without revoked_jwts a stolen JWT could still be
-- probed against /license/validate, which echoes Valid:true for any
-- signature-valid, non-expired token even after a key_hash rotation;
-- this table fixes that probe path.
--
-- Every signed license JWT carries a unique `jti` claim
-- (`internal/license/jwt.go:190, 218`), but nothing persists which
-- jtis have been revoked. The license validation handler can now
-- reject a presented JWT whose jti is here. The CLI pulls a
-- "revoked since X" list lazily on each license refresh so the
-- offline-validation property is preserved with a bounded staleness
-- window.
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
