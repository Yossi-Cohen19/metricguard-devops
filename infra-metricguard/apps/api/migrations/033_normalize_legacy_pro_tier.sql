-- 033_normalize_legacy_pro_tier.sql
--
-- `pro` was the old paid-tier spelling. The product surface now has Credits
-- and Enterprise only, and existing API/frontend gates already treat `pro` as
-- Enterprise-equivalent. Normalize the stored tier so future key rotations,
-- billing display, and admin metrics do not fall through legacy/default paths.
--
-- This does not rotate keys or rewrite JWTs; the next refresh/regenerate path
-- mints an Enterprise JWT/key prefix from the normalized tier.

UPDATE licenses
SET tier = 'enterprise'
WHERE tier = 'pro';
