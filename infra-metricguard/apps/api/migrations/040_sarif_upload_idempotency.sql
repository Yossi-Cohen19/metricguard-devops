-- 040_sarif_upload_idempotency.sql
--
-- A client retry after a stored SARIF response is lost must return the original
-- report instead of redeeming another receipt, reserving another credit, or
-- inserting a duplicate report. Keys are scoped to the authenticated org. The
-- API workers coordinate through a renewable ownership lease on this row;
-- waiting retries do not retain a database-pool connection.

CREATE TABLE IF NOT EXISTS sarif_upload_idempotency (
    org_id            TEXT NOT NULL,
    idempotency_key   TEXT NOT NULL,
    owner_token       UUID NOT NULL DEFAULT gen_random_uuid(),
    lease_expires_at  TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 seconds'),
    state             TEXT NOT NULL DEFAULT 'processing'
                      CHECK (state IN ('processing', 'stored', 'completed')),
    prepared_report_id UUID,
    report_id         UUID REFERENCES sarif_reports(id) ON DELETE CASCADE,
    response_status   INTEGER,
    response_message  TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (org_id, idempotency_key),
    CHECK (char_length(idempotency_key) BETWEEN 16 AND 200),
    CHECK (
        (state = 'processing')
        OR (state = 'stored' AND report_id IS NOT NULL)
        OR (report_id IS NOT NULL AND response_status BETWEEN 200 AND 299)
    )
);

CREATE INDEX IF NOT EXISTS idx_sarif_upload_idempotency_report
    ON sarif_upload_idempotency (org_id, report_id);

-- Migration 037 predates this table, so apply the same tenant-isolation policy
-- explicitly instead of relying on its table list.
ALTER TABLE sarif_upload_idempotency ENABLE ROW LEVEL SECURITY;
ALTER TABLE sarif_upload_idempotency FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS sarif_upload_idempotency_org_isolation
    ON sarif_upload_idempotency;
CREATE POLICY sarif_upload_idempotency_org_isolation
    ON sarif_upload_idempotency
    USING (org_id = current_setting('app.org_id', true))
    WITH CHECK (org_id = current_setting('app.org_id', true));
