-- Additive per-row metadata and schema version for incremental Tables updates.
ALTER TABLE user_table_rows ADD COLUMN meta_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE user_tables ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
