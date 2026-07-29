ALTER TABLE findings
    DROP CONSTRAINT IF EXISTS findings_proof_depth_check;

ALTER TABLE findings
    DROP COLUMN IF EXISTS proof_depth;
