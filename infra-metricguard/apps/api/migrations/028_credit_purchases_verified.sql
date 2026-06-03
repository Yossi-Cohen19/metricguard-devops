-- 028_credit_purchases_verified.sql
--
-- rank=40 (R934-followup infra-metricguard audit, MEDIUM).
--
-- handleCreditPurchase trusts cs.AmountTotal from the Stripe checkout
-- session and credits the wallet by the bundle metadata, with no
-- cross-check against the configured per-bundle price. If a price ID is
-- misconfigured (or someone replays an older bundle's session) the
-- customer can land in the wallet without paying the sticker price.
--
-- Add a `verified` column so the handler can record drift without
-- crediting the wallet: verified=true on amount-match (the current
-- happy path; existing rows are presumed verified), verified=false when
-- amountCents != expectedCents. The admin Stripe-drift view filters on
-- verified=false to surface mis-billings for manual reconciliation.
--
-- Idempotent and back-compat — re-runs as a no-op on a clean DB.

ALTER TABLE credit_purchases
    ADD COLUMN IF NOT EXISTS verified BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS idx_credit_purchases_unverified
    ON credit_purchases (org_id, created_at) WHERE verified = false;
