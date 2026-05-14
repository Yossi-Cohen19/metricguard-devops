-- DOWN for 013_license_rotation_cooldown.sql
--
-- Drops the `last_rotated_at` column. The license.Regenerate
-- cool-down gate reads this column — the API binary MUST be rolled
-- back to a pre-013 image BEFORE this DOWN runs, otherwise the gate
-- panics on a missing column.

ALTER TABLE licenses
    DROP COLUMN IF EXISTS last_rotated_at;
