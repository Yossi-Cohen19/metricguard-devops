-- 041_sarif_report_parse_state_down.sql

ALTER TABLE sarif_reports
    DROP COLUMN IF EXISTS parse_state;
