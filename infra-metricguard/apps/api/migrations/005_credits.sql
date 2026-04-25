-- 005_credits.sql
-- Credit wallet columns on licenses
ALTER TABLE licenses
    ADD COLUMN IF NOT EXISTS credits INTEGER NOT NULL DEFAULT 0 CHECK (credits >= 0),
    ADD COLUMN IF NOT EXISTS reserved_credits INTEGER NOT NULL DEFAULT 0 CHECK (reserved_credits >= 0);

-- Extend the tier constraint to include 'credits'
ALTER TABLE licenses DROP CONSTRAINT IF EXISTS licenses_tier_check;
ALTER TABLE licenses ADD CONSTRAINT licenses_tier_check
    CHECK (tier IN ('free', 'pro', 'enterprise', 'credits'));

-- Scan reservation log (one row per CLI scan attempt)
CREATE TABLE IF NOT EXISTS scan_reservations (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id       TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'completed', 'expired')),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at   TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '1 hour',
    completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_scan_reservations_org
    ON scan_reservations (org_id);
CREATE INDEX IF NOT EXISTS idx_scan_reservations_expire
    ON scan_reservations (expires_at) WHERE status = 'pending';

-- Credit purchase audit log (one row per Stripe checkout)
CREATE TABLE IF NOT EXISTS credit_purchases (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id                  TEXT NOT NULL,
    credits                 INTEGER NOT NULL CHECK (credits > 0),
    amount_cents            INTEGER NOT NULL CHECK (amount_cents > 0),
    stripe_checkout_session TEXT,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_credit_purchases_org
    ON credit_purchases (org_id);
