-- Add request/response trace capture and per-endpoint aggregate report columns to loadtest_runs.
ALTER TABLE loadtest_runs ADD COLUMN trace_mode TEXT NOT NULL DEFAULT 'off';
ALTER TABLE loadtest_runs ADD COLUMN traces_json TEXT;
ALTER TABLE loadtest_runs ADD COLUMN aggregate_json TEXT;
