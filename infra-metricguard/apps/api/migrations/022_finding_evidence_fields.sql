-- 022_finding_evidence_fields.sql
--
-- Sprint D2 (post-R923, audit item D2.4 / D2.3): the scanner emits rich
-- Sprint-12 + classifier evidence on every finding (SSA sink, inter-procedural
-- taint path, the signal-classifier gate that decided the verdict, the
-- developer-asserted API cardinality contract, the cardinality class, the final
-- classification, and a full structured evidence blob), but the SaaS findings
-- table dropped all of it on the SARIF -> API path. The dashboard could not show
-- WHY a finding fired, and a fp-candidate that the classifier promoted to
-- TRUE_DANGER was being persisted as `status = suppressed` (hiding confirmed
-- TPs) because suppression was inferred from the heuristic `is_suppressed`
-- flag instead of the explicit final classification.
--
-- This migration is additive and backward-compatible: every column is NOT NULL
-- with a benign default, so old CLI builds that omit the fields still insert
-- cleanly and pre-022 rows read as empty/`[]`/`{}`. It is independent of the
-- pending 020d_rls / 036 migrations and can be applied in any order relative to
-- them.

ALTER TABLE findings ADD COLUMN IF NOT EXISTS matched_gate       TEXT  NOT NULL DEFAULT '';
ALTER TABLE findings ADD COLUMN IF NOT EXISTS api_hint           TEXT  NOT NULL DEFAULT '';
ALTER TABLE findings ADD COLUMN IF NOT EXISTS ssa_sink           TEXT  NOT NULL DEFAULT '';
ALTER TABLE findings ADD COLUMN IF NOT EXISTS cardinality_class  TEXT  NOT NULL DEFAULT '';
-- Final signal-classifier verdict (true_danger / needs_review / noise / '').
-- Distinct from `status` (open/suppressed/resolved): `classification` is the
-- engine's judgement, `status` is the lifecycle state the dashboard acts on.
ALTER TABLE findings ADD COLUMN IF NOT EXISTS classification     TEXT  NOT NULL DEFAULT '';
ALTER TABLE findings ADD COLUMN IF NOT EXISTS engine_confidence  TEXT  NOT NULL DEFAULT '';
ALTER TABLE findings ADD COLUMN IF NOT EXISTS why_risky          TEXT  NOT NULL DEFAULT '';
-- Ordered inter-procedural taint hops (array of strings).
ALTER TABLE findings ADD COLUMN IF NOT EXISTS taint_path         JSONB NOT NULL DEFAULT '[]'::jsonb;
-- Full structured evidence (ssa trace, dfa reasoning, archetype rationale).
ALTER TABLE findings ADD COLUMN IF NOT EXISTS evidence           JSONB NOT NULL DEFAULT '{}'::jsonb;
