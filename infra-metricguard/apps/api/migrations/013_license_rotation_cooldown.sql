-- 013_license_rotation_cooldown.sql
--
-- G1-11: track when each license was last rotated so the
-- /api/v1/license/regenerate handler can enforce a 24-hour
-- cool-down per org. Without this, an attacker who briefly read a
-- license key (e.g. from a leaked CI log) could rotate the key
-- repeatedly and lock the legitimate customer out — there is no
-- 2FA gate on the rotation path today (Clerk session is required
-- only to read the new key, not to perform the rotation).
--
-- The migration is additive and back-compatible: existing rows
-- get `last_rotated_at = NULL`, which means "no recorded rotation"
-- and the cool-down gate treats that as "rotation allowed".

ALTER TABLE licenses
    ADD COLUMN IF NOT EXISTS last_rotated_at TIMESTAMPTZ;
