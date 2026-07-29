-- Revert `findings.lcfl_status` to migration 023's 5-member CHECK.
--
-- NOT a pure inverse, and deliberately so. Rows carrying one of the five
-- statuses added after 023 cannot satisfy the narrow constraint, so a blind
-- re-add would fail on validation. Those rows are NULLed first: NULL means
-- "the producer did not state an LCFL status", which is the honest reading
-- once the schema can no longer represent what the producer actually said.
--
-- This is lossy. It is the correct kind of lossy — the alternative is either
-- a failed rollback or silently rewriting `NO_DATA` into `PROVIDER_UNAVAILABLE`,
-- which would assert a backend outage that never happened.

UPDATE findings
SET lcfl_status = NULL
WHERE lcfl_status IN (
    'OBSERVED_GRAY_ZONE',
    'NO_DATA',
    'METRIC_NAME_UNRESOLVED',
    'PROVIDER_AUTH_FAILED',
    'PROVIDER_ERROR'
);

ALTER TABLE findings DROP CONSTRAINT IF EXISTS findings_lcfl_status_check;

ALTER TABLE findings
    ADD CONSTRAINT findings_lcfl_status_check
    CHECK (lcfl_status IS NULL OR lcfl_status IN (
        'NOT_QUERIED',
        'OBSERVED_BOUNDED',
        'OBSERVED_UNBOUNDED',
        'PROVIDER_UNAVAILABLE',
        'TIER_DISABLED'
    ));
