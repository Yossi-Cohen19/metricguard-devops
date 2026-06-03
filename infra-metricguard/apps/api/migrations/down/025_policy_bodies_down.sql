-- Down for 025_policy_bodies.sql
--
-- Drops the policy_bodies table CASCADE. The PolicySourcePanel falls
-- back to a hash-only display when the row is absent, so removing the
-- table leaves the dashboard functional — only the inline YAML view
-- stops working. policy_results rows remain untouched (policy_results
-- never had an FK to policy_bodies).
--
-- All policy YAML bodies and their first_seen_at / last_seen_at
-- timestamps are lost — restore from RDS PITR if the corpus must be
-- recovered.

DROP TABLE IF EXISTS policy_bodies CASCADE;
