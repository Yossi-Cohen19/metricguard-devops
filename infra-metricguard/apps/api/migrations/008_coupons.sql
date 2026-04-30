-- 008_coupons.sql
-- Promotional coupon codes: an org redeems a code once and gets a fixed
-- number of scan credits added to their wallet. The launch celebration
-- coupon is seeded below; future coupons can be added with INSERT.

CREATE TABLE IF NOT EXISTS coupons (
    code             TEXT PRIMARY KEY,
    description      TEXT NOT NULL DEFAULT '',
    credits          INTEGER NOT NULL CHECK (credits > 0),
    expires_at       TIMESTAMPTZ NOT NULL,
    -- NULL = unlimited number of redemptions (still capped to one per org)
    max_redemptions  INTEGER,
    active           BOOLEAN NOT NULL DEFAULT true,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_coupons_active_unexpired
    ON coupons (code) WHERE active = true;

-- One row per (coupon, org) — enforces "one redemption per org" via the
-- UNIQUE constraint, so the handler can INSERT and let the DB reject
-- duplicate attempts atomically.
CREATE TABLE IF NOT EXISTS coupon_redemptions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    coupon_code     TEXT NOT NULL REFERENCES coupons(code) ON DELETE RESTRICT,
    org_id          TEXT NOT NULL,
    credits_granted INTEGER NOT NULL CHECK (credits_granted > 0),
    redeemed_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (coupon_code, org_id)
);

CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_coupon
    ON coupon_redemptions (coupon_code);
CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_org
    ON coupon_redemptions (org_id);

-- Seed the launch celebration coupon. Idempotent — re-running this migration
-- preserves any tweaks made via UPDATE (e.g. extending the expiry).
INSERT INTO coupons (code, description, credits, expires_at, max_redemptions)
VALUES (
    'CELEBRATING_METRICGUARD_LAUNCH',
    'Launch celebration — 3 free scans for our early adopters. Thank you!',
    3,
    '2026-06-01 23:59:59+00',
    NULL
)
ON CONFLICT (code) DO NOTHING;
