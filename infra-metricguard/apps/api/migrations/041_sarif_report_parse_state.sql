-- 041_sarif_report_parse_state.sql
--
-- Store the customer-safe result of synchronous finding extraction. Reports
-- accepted before this migration remain conservative because the old schema
-- did not record whether an empty report was clean or extraction failed.

ALTER TABLE sarif_reports
    ADD COLUMN IF NOT EXISTS parse_state TEXT NOT NULL DEFAULT 'needs_attention';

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
