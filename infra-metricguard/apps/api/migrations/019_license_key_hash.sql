-- 019_license_key_hash.sql
--
-- B-1 / G4 Issue 1 (P0) — licenses.key was stored as a plaintext bearer
-- credential. A pg_dump / snapshot / read-replica leak handed an attacker every
-- customer's working CLI key.
--
-- Fix part 1 (hash, not encrypt): a license key is 160-bit CSPRNG output the
-- customer already holds and the dashboard reads from Clerk metadata — the
-- server never needs to re-derive it. So we store only SHA-256(key) and look up
-- by hash. A hashed dump is useless.
--
-- This migration is the additive, dual-read half: it adds key_hash, backfills
-- it from the existing plaintext key (in-SQL via pgcrypto digest(), which equals
-- Go license.HashKey byte-for-byte), and adds a UNIQUE index. The plaintext
-- `key` column stays in place during the dual-read rollout window; it is removed
-- in a later migration (021) once every pod reads by hash. See
-- prompts/r2_fix/sprint_03_b1_design.md §1.4.
--
-- Idempotent: re-runs as a no-op on a DB that already has key_hash.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

ALTER TABLE licenses ADD COLUMN IF NOT EXISTS key_hash BYTEA;

-- Backfill: digest(key,'sha256') == sha256.Sum256([]byte(key)) in Go.
UPDATE licenses SET key_hash = digest(key, 'sha256') WHERE key_hash IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_licenses_key_hash ON licenses (key_hash);
