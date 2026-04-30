-- 009_org_name.sql
-- Cache the Clerk organisation display name on the license row so the admin
-- dashboard can render "Acme Corp" instead of "org_3D4..." without a Clerk
-- API call per row.

ALTER TABLE licenses
    ADD COLUMN IF NOT EXISTS org_name TEXT NOT NULL DEFAULT '';
