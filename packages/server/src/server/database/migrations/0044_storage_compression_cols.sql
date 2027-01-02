-- Additive compressed payload columns for loadtest_runs (legacy text columns kept for zero-downtime rollback).
ALTER TABLE loadtest_runs ADD COLUMN log_tail_zstd BLOB;
ALTER TABLE loadtest_runs ADD COLUMN summary_zstd BLOB;
