-- 012_backfill_label_name.sql
--
-- G1-02 / D1 Issue 2 — back-fill the `findings.label_name` column for
-- pre-Sprint-29 rows.
--
-- The engine's SARIF emitter (metricguard/reporters/sarif_exporter.py)
-- writes the per-finding label under `label_or_tag_name`. The SaaS Go
-- parser at internal/parser/sarif.go expected `label_name` only, so
-- every historical row in the `findings` table has an empty
-- `label_name` column even though the value is sitting in the
-- `sarif_reports.raw_report` JSONB blob for the same scan.
--
-- Sprint 29's parser change (`label_or_tag_name` → `label_name`
-- coalesce) closes the bug for new uploads. This migration recovers
-- the historical rows by extracting the label from the SARIF result
-- properties.
--
-- Note: SARIF stores `runs[].results[]` as a JSON array. We can't join
-- by ordinal across runs/results in a single safe SQL statement, so we
-- use a fingerprint-based lookup — every finding's `fingerprint`
-- column matches the SARIF `fingerprints.metricguardFingerprint/v1`
-- field that the engine emits, which is unique within a report.
UPDATE findings AS f
SET label_name = COALESCE(NULLIF(extracted.label, ''), f.label_name)
FROM (
    SELECT
        sr.id AS report_id,
        result -> 'fingerprints' ->> 'metricguardFingerprint/v1' AS fingerprint,
        COALESCE(
            result -> 'properties' -> 'metricguard' ->> 'label_name',
            result -> 'properties' -> 'metricguard' ->> 'label_or_tag_name'
        ) AS label
    FROM sarif_reports sr
    CROSS JOIN LATERAL jsonb_array_elements(sr.raw_report -> 'runs') AS run
    CROSS JOIN LATERAL jsonb_array_elements(run -> 'results') AS result
    WHERE sr.raw_report ? 'runs'
) AS extracted
WHERE f.report_id = extracted.report_id
  AND f.fingerprint = extracted.fingerprint
  AND COALESCE(f.label_name, '') = ''
  AND extracted.label IS NOT NULL
  AND extracted.label <> '';
