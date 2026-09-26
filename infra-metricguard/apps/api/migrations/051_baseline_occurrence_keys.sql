-- 051_baseline_occurrence_keys.sql
--
-- Per-occurrence baseline matching (Round1057 R7 report audit, R7-015).
--
-- Baselines used to suppress an uploaded finding when its LINE-AGNOSTIC
-- fingerprint (SARIF properties.metricguard.fingerprint) was in the stored
-- set. That fingerprint is shared by the sinks of one rule/metric/label
-- identity (per file when that identity is incomplete), so
-- baselining one sink silently hid every other sink of it — including a new
-- sink added later in another file. The CLI's own v4 baseline matches the
-- per-occurrence content hash instead (SARIF
-- partialFingerprints.primaryLocationLineHash); this migration gives the SaaS
-- the same key on both sides of the join.
--
--   findings.occurrence_key   — the upload's primaryLocationLineHash for the
--                               row. NULL = the upload carried none (native
--                               JSON, older producers).
--   baselines.occurrence_keys — JSON array of {"fingerprint", "occurrence_key"}
--                               pairs. NULL = a legacy fingerprint-only
--                               baseline (matched by fingerprint membership,
--                               disclosed as "baseline match (legacy
--                               fingerprint)"). Non-NULL and current (next
--                               column) = the ONLY suppression authority for
--                               that baseline.
--   baselines.occurrence_keys_created_at
--                             — the created_at of the upload that wrote
--                               occurrence_keys. The occurrence-aware writer
--                               sets both from one NOW() in one statement.
--                               The keys are current ONLY while this equals
--                               created_at: a writer that predates this
--                               migration (an old pod during a rolling deploy,
--                               or a rolled-back image) upserts fingerprints and
--                               created_at but not the keys, and the mismatch
--                               makes the reader treat the row as a legacy
--                               fingerprint baseline instead of honouring keys
--                               the latest upload no longer names.
--
-- Every column is nullable with no default, so ADD COLUMN is a catalog-only
-- change (no table rewrite) on PostgreSQL 11+. No index: none of these columns
-- is a query predicate — the parser loads one baseline row per upload and matches
-- in memory.

ALTER TABLE findings
    ADD COLUMN IF NOT EXISTS occurrence_key TEXT;

ALTER TABLE baselines
    ADD COLUMN IF NOT EXISTS occurrence_keys JSONB;

ALTER TABLE baselines
    ADD COLUMN IF NOT EXISTS occurrence_keys_created_at TIMESTAMPTZ;
