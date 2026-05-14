-- DOWN for 014_stripe_idempotency_credit_unique_grace.sql
--
-- Drops the three additions: the processed_stripe_events idempotency
-- table, the UNIQUE on credit_purchases.stripe_checkout_session, and
-- the licenses.grace_until column.
--
-- The Stripe webhook handler MUST be rolled back to a pre-014 image
-- BEFORE this DOWN runs — it now reads/writes all three.

ALTER TABLE credit_purchases
    DROP CONSTRAINT IF EXISTS credit_purchases_session_unique;

DROP INDEX IF EXISTS idx_licenses_grace_until;

ALTER TABLE licenses
    DROP COLUMN IF EXISTS grace_until;

DROP INDEX IF EXISTS idx_processed_stripe_events_received_at;
DROP TABLE IF EXISTS processed_stripe_events;
