-- DOWN for 018_jwt_revocation.sql
--
-- Drops the revoked_jwts table and its indexes. The API binary MUST
-- be rolled back to a pre-018 image BEFORE this DOWN runs — the
-- Regenerate / downgradeToCredits handlers + RevokedJTIs endpoint
-- all reference the table.
--
-- Note: rolling this back forfeits the ability to invalidate stolen
-- JWTs short of waiting for the 30-day exp. Only run if a deploy of
-- 018 itself caused an incident (e.g. the new revoke writes blocked
-- an unrelated path).

DROP INDEX IF EXISTS idx_revoked_jwts_org;
DROP INDEX IF EXISTS idx_revoked_jwts_revoked_at;
DROP TABLE IF EXISTS revoked_jwts;
