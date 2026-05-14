-- DOWN for 012_backfill_label_name.sql
--
-- The forward migration was a pure data back-fill — it only UPDATEd
-- existing rows in `findings.label_name` from the underlying SARIF
-- blob. There is no schema change to reverse.
--
-- Reverting the data would mean clearing `label_name` for rows that
-- were back-filled, which destroys correct state. The DOWN path for
-- that scenario is to restore from RDS snapshot taken before the
-- back-fill (default daily snapshot retention covers 7 days).

-- No-op intentional. This file exists for index completeness.
SELECT 1 WHERE false;
