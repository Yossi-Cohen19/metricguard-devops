-- 014_stripe_idempotency_credit_unique_grace.sql
--
-- Three Stripe-webhook correctness DDL changes for Sprint 30 (G2):
--
-- 1. processed_stripe_events idempotency table (G2-Issue-2). Stripe
--    documents at-least-once webhook delivery and exposes a "Resend"
--    button on the dashboard. Pre-S30 the handler dispatched on
--    event.Type only and reconstructed idempotency per-handler
--    ("tier already enterprise, skip"), which leaked in three places —
--    every replay of customer.subscription.updated re-minted a fresh
--    Enterprise JWT and re-fired the founder Slack alert.
--
-- 2. UNIQUE on credit_purchases.stripe_checkout_session (G2-Issue-4).
--    Pre-S30 the credit handler ran SELECT id ... then INSERT on the
--    pool (NOT in the same transaction), with no UNIQUE fallback. Two
--    concurrent deliveries for the same session could both pass the
--    SELECT and both INSERT, doubling credits.
--
-- 3. licenses.grace_until TIMESTAMPTZ column (G2-Issue-8). When a
--    customer cancels at period end (cancel_at_period_end=true on the
--    Subscription), pre-S30 the handler rotated the key+JWT immediately
--    on subscription.deleted, breaking every CI pipeline at midnight.
--    The column records the period-end timestamp so the actual
--    rotation is deferred to a daily sweeper.
--
-- Cross-witness: G4 (Sprint 44) owns the broader DDL sweep. This slice
-- ships in Sprint 30 because the launch-blocker fixes for G2-2, G2-4,
-- and G2-8 depend on the schema. Idempotent and back-compat — re-runs
-- as a no-op.

CREATE TABLE IF NOT EXISTS processed_stripe_events (
    event_id    TEXT PRIMARY KEY,
    event_type  TEXT NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_processed_stripe_events_received_at
    ON processed_stripe_events (received_at);

-- Dedup any pre-existing duplicate (stripe_checkout_session) rows.
-- Keeps the earliest row per session. Only operates on non-NULL
-- sessions — historical manual back-fills without a session value are
-- left alone (PostgreSQL allows multiple NULLs in a UNIQUE constraint).
-- No-op on a clean DB.
DELETE FROM credit_purchases a
    USING credit_purchases b
    WHERE a.stripe_checkout_session IS NOT NULL
      AND b.stripe_checkout_session IS NOT NULL
      AND a.stripe_checkout_session = b.stripe_checkout_session
      AND a.created_at > b.created_at;

ALTER TABLE credit_purchases
    DROP CONSTRAINT IF EXISTS credit_purchases_session_unique;
ALTER TABLE credit_purchases
    ADD CONSTRAINT credit_purchases_session_unique
        UNIQUE (stripe_checkout_session);

ALTER TABLE licenses
    ADD COLUMN IF NOT EXISTS grace_until TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_licenses_grace_until
    ON licenses (grace_until) WHERE grace_until IS NOT NULL;
