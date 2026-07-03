-- 035_upload_receipts.sql
--
-- Credits scans pay at /credits/complete. This table carries a single-use
-- server-minted receipt that lets the already-scanned report upload later
-- without charging a second credit.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS upload_receipts (
    id             TEXT PRIMARY KEY DEFAULT ('mgr_' || encode(gen_random_bytes(32), 'hex')),
    org_id         TEXT NOT NULL,
    reservation_id UUID NOT NULL REFERENCES scan_reservations(id) ON DELETE CASCADE,
    status         TEXT NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'redeemed')),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    redeemed_at    TIMESTAMPTZ,
    UNIQUE (reservation_id)
);

CREATE INDEX IF NOT EXISTS idx_upload_receipts_org_status
    ON upload_receipts (org_id, status);
