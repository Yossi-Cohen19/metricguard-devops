-- 007_payment_status.sql
-- Tracks Stripe billing health so the CLI can surface a "past due — renew
-- soon" warning during the 7-day grace window. Set by invoice.payment_failed
-- and cleared by invoice.payment_succeeded.

ALTER TABLE licenses
    ADD COLUMN IF NOT EXISTS payment_status   TEXT NOT NULL DEFAULT 'active'
        CHECK (payment_status IN ('active', 'past_due', 'canceled')),
    ADD COLUMN IF NOT EXISTS past_due_since   TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_licenses_payment_status
    ON licenses (payment_status) WHERE payment_status != 'active';
