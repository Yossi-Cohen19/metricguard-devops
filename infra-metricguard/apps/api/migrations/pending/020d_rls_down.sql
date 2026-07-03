-- pending/020d_rls_down.sql
--
-- Reverse of 020d_rls.sql. Drops the policies and disables RLS on every tenant
-- table + orgs. Leaves the metricguard_app role in place (dropping a role that
-- may own granted objects / active sessions is an operator decision); revoke its
-- grants manually if the role is being retired.
--
-- Run order: roll the API back to the master-pool-only image FIRST, then apply.
--
-- Idempotent.

DO $$
DECLARE
    t TEXT;
    tables TEXT[] := ARRAY[
        'licenses','sarif_reports','findings','integration_configs','teams',
        'baselines','policy_results','credit_purchases','scan_reservations',
        'coupon_redemptions','scan_errors','revoked_jwts','policy_bodies',
        'admin_audit_log','upload_receipts','orgs'
    ];
BEGIN
    FOREACH t IN ARRAY tables LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_org_isolation', t);
        EXECUTE format('DROP POLICY IF EXISTS orgs_self_isolation ON %I', t);
        EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I DISABLE ROW LEVEL SECURITY', t);
    END LOOP;
END $$;
