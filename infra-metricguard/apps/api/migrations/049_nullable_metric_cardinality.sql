-- 049_nullable_metric_cardinality.sql
--
-- Make findings.metric_cardinality nullable so a WITHHELD series/cardinality
-- estimate can be stored as SQL NULL, distinguishable from a genuine measured
-- zero.
--
-- Migration 016 set metric_cardinality NOT NULL DEFAULT 0 on the assumption
-- that 0-for-NULL was a harmless normalization. The cost-withheld work
-- (migration 047) established the opposite contract for the monetary field:
-- an estimate the producer deliberately declined to state must never be
-- rendered as a confident zero. This migration extends that contract to the
-- series/cardinality axis: NULL means "the producer withheld or never stated
-- the estimate"; 0 means "a genuine measured zero".
--
-- Additive and backward-compatible: existing rows keep their stored values
-- (including the 0s written under the old contract), the DEFAULT 0 is
-- dropped so an INSERT that omits the column stores NULL (unknown) rather
-- than fabricating a measurement, and the parser always binds the column
-- explicitly anyway. assumed_cardinality has been nullable since its
-- introduction in migration 038; no change is needed there.

ALTER TABLE findings
    ALTER COLUMN metric_cardinality DROP NOT NULL,
    ALTER COLUMN metric_cardinality DROP DEFAULT;
