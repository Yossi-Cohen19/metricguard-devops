-- 040_sarif_upload_idempotency_down.sql
-- Roll back only the idempotency ledger introduced by migration 040.

DROP TABLE IF EXISTS sarif_upload_idempotency;
