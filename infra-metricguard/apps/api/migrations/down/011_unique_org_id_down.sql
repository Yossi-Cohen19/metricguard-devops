-- DOWN for 011_unique_org_id.sql
--
-- Drops the UNIQUE constraint added by the forward migration. The
-- duplicate-row dedup at the top of the forward file is NOT reversed
-- — those rows were destroyed in the dedup DELETE and are recoverable
-- only via RDS snapshot.

ALTER TABLE licenses
    DROP CONSTRAINT IF EXISTS licenses_org_id_unique;
