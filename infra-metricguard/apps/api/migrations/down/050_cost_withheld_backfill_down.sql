-- 050 down: intentional no-op.
--
-- The backfill collapsed "flag predates row" (NULL) into an explicit
-- FALSE; the distinction is not recoverable after the fact, and both
-- values render identically for rows carrying a stated cost. Reverting
-- to NULL would fabricate "unknown" states that never existed.
SELECT 1;
