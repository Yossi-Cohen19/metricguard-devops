-- 041_sarif_report_parse_state.sql
--
-- Store the customer-safe result of synchronous finding extraction. Existing
-- reports with stored findings can be classified as findings. Existing empty
-- reports stay conservative because the old schema did not record whether
-- they were clean or extraction failed.

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_attribute
        WHERE attrelid = 'sarif_reports'::regclass
          AND attname = 'parse_state'
          AND NOT attisdropped
    ) THEN
        ALTER TABLE sarif_reports
            ADD COLUMN parse_state TEXT NOT NULL DEFAULT 'needs_attention';

        UPDATE sarif_reports r
        SET parse_state = 'findings'
        WHERE EXISTS (
            SELECT 1
            FROM findings f
            WHERE f.report_id = r.id
              AND f.org_id = r.org_id
        );
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'sarif_reports_parse_state_check'
          AND conrelid = 'sarif_reports'::regclass
    ) THEN
        ALTER TABLE sarif_reports
            ADD CONSTRAINT sarif_reports_parse_state_check
            CHECK (parse_state IN ('clean', 'findings', 'needs_attention'));
    END IF;
END $$;
