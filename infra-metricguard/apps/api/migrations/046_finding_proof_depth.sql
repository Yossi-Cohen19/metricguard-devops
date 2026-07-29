-- 046_finding_proof_depth.sql
--
-- Persist how much of the source -> sink chain the scanner actually proved for
-- a finding (CLI evidence schema v3, `properties.metricguard.proof_depth`).
-- Severity is the rule's static risk class and says nothing about proof
-- strength; without this column the dashboard cannot tell a validated flow
-- from a bare pattern match.
--
-- Nullable and additive: every finding ingested from a v2 (or older) SARIF
-- payload keeps NULL, which means "the producer did not state a proof depth",
-- NOT "pattern_only". The CHECK admits NULL for exactly that reason. Readers
-- must render NULL as unknown rather than defaulting it to any member value.

ALTER TABLE findings
    ADD COLUMN IF NOT EXISTS proof_depth TEXT;

ALTER TABLE findings
    DROP CONSTRAINT IF EXISTS findings_proof_depth_check;

ALTER TABLE findings
    ADD CONSTRAINT findings_proof_depth_check
    CHECK (
        proof_depth IS NULL
        OR proof_depth IN (
            'validated_flow',
            'traced_source',
            'resolved_sink',
            'pattern_only',
            'not_applicable'
        )
    );
