-- 034_finding_code_snippet.sql
--
-- The SARIF exporter already emits the offending source line under
-- locations[].physicalLocation.region.snippet.text, but the SaaS parser only
-- persisted startLine/endLine. This additive column carries that display
-- snippet to overview/list/detail surfaces without affecting older uploads.

ALTER TABLE findings
    ADD COLUMN IF NOT EXISTS code_snippet TEXT NOT NULL DEFAULT '';
