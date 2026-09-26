-- 051 down: drop the per-occurrence baseline columns.
--
-- Roll the API back to an image that predates occurrence-key matching FIRST
-- (that image neither writes findings.occurrence_key nor reads
-- baselines.occurrence_keys). Dropping the columns discards the stored
-- occurrence keys; baselines fall back to their `fingerprints` column, which
-- the upload handler always populates, so every baseline stays usable as a
-- fingerprint-only baseline.
ALTER TABLE baselines
    DROP COLUMN IF EXISTS occurrence_keys_created_at;

ALTER TABLE baselines
    DROP COLUMN IF EXISTS occurrence_keys;

ALTER TABLE findings
    DROP COLUMN IF EXISTS occurrence_key;
