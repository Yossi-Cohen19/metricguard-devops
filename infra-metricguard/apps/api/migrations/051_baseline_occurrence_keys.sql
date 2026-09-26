-- 051_baseline_occurrence_keys.sql
--
-- Per-occurrence baseline matching (Round1057 R7 report audit, R7-015).
--
-- Baselines used to suppress an uploaded finding when its LINE-AGNOSTIC
-- fingerprint (SARIF properties.metricguard.fingerprint) was in the stored
-- set. That fingerprint is shared by every sink of one rule/metric/label, so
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
--                               fingerprint)"). Non-NULL = the ONLY suppression
--                               authority for that baseline.
--
-- Both columns are nullable with no default, so ADD COLUMN is a catalog-only
-- change (no table rewrite) on PostgreSQL 11+. No index: neither column is a
-- query predicate — the parser loads one baseline row per upload and matches
-- in memory.

ALTER TABLE findings
    ADD COLUMN IF NOT EXISTS occurrence_key TEXT;

ALTER TABLE baselines
    ADD COLUMN IF NOT EXISTS occurrence_keys JSONB;
