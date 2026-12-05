CREATE TABLE IF NOT EXISTS sequences (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL,
    name TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    min_value INTEGER NOT NULL DEFAULT 1,
    max_value INTEGER NOT NULL DEFAULT 9223372036854775807,
    current_value INTEGER NOT NULL DEFAULT 0,
    increment_by INTEGER NOT NULL DEFAULT 1,
    cache_size INTEGER NOT NULL DEFAULT 100,
    zero_pad INTEGER NOT NULL DEFAULT 0,
    format_template TEXT NOT NULL DEFAULT '{value}',
    cycle INTEGER NOT NULL DEFAULT 0,
    alert_threshold_pct INTEGER NOT NULL DEFAULT 80,
    prefix_pool_json TEXT NOT NULL DEFAULT '[]',
    prefix_index INTEGER NOT NULL DEFAULT 0,
    pool_connection_id TEXT,
    pool_query TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sequences_owner ON sequences(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_sequences_name ON sequences(name);
