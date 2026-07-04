-- down/020_encrypt_jwt_and_integration_secrets_down.sql
--
-- Reverse of 020_encrypt_jwt_and_integration_secrets.sql. Clean inverse — the
-- plaintext jwt_token / config columns are still present during the dual-read
-- window, so dropping the ciphertext columns loses no live data (any rows the
-- Go backfill already encrypted retain their plaintext source until 036).
--
-- Run order: roll the API back to a pre-020 image FIRST, then apply this.
--
-- Idempotent.

ALTER TABLE licenses            DROP COLUMN IF EXISTS jwt_token_enc;
ALTER TABLE integration_configs DROP COLUMN IF EXISTS config_enc;
