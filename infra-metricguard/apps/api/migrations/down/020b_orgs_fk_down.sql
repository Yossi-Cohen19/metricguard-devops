-- down/020b_orgs_fk_down.sql
--
-- Reverse of 020b_orgs_fk.sql. Drops every tenant-table FK and the `orgs`
-- table. Clean inverse — `orgs` was a pure additive backbone (its rows are
-- derived from the tenant tables), so dropping it loses no tenant data.
--
-- Run order: roll the API back to a pre-020b image FIRST (so onboarding.go does
-- not try to INSERT into orgs), then apply this.
--
-- Idempotent.

DO $$
DECLARE
    t TEXT;
    tables TEXT[] := ARRAY[
        'licenses','sarif_reports','findings','integration_configs','teams',
        'baselines','policy_results','credit_purchases','scan_reservations',
        'coupon_redemptions','scan_errors','revoked_jwts'
    ];
BEGIN
    FOREACH t IN ARRAY tables LOOP
        EXECUTE format('ALTER TABLE %I DROP CONSTRAINT IF EXISTS %I', t, t || '_org_id_fkey');
    END LOOP;
END $$;

DROP TABLE IF EXISTS orgs;
