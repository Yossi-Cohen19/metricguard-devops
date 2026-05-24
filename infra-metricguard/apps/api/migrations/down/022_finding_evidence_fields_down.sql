-- Down for 022_finding_evidence_fields.sql
ALTER TABLE findings DROP COLUMN IF EXISTS matched_gate;
ALTER TABLE findings DROP COLUMN IF EXISTS api_hint;
ALTER TABLE findings DROP COLUMN IF EXISTS ssa_sink;
ALTER TABLE findings DROP COLUMN IF EXISTS cardinality_class;
ALTER TABLE findings DROP COLUMN IF EXISTS classification;
ALTER TABLE findings DROP COLUMN IF EXISTS engine_confidence;
ALTER TABLE findings DROP COLUMN IF EXISTS why_risky;
ALTER TABLE findings DROP COLUMN IF EXISTS taint_path;
ALTER TABLE findings DROP COLUMN IF EXISTS evidence;
