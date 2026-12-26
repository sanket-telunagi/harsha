-- Add durable zero-data-loss extraction config, byte-offset cursor, stats, and preview storage.
ALTER TABLE loadtest_projects ADD COLUMN extract_config_json TEXT;
ALTER TABLE loadtest_runs ADD COLUMN extract_config_json TEXT;
ALTER TABLE loadtest_runs ADD COLUMN extract_offset INTEGER NOT NULL DEFAULT 0;
ALTER TABLE loadtest_runs ADD COLUMN extract_stats_json TEXT;
ALTER TABLE loadtest_runs ADD COLUMN extracted_preview_json TEXT;
