CREATE TABLE IF NOT EXISTS user_tables (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    primary_key_column TEXT,
    schema_mode TEXT NOT NULL DEFAULT 'auto_evolve',
    columns_json TEXT NOT NULL DEFAULT '[]',
    views_json TEXT NOT NULL DEFAULT '[]',
    active_view_id TEXT NOT NULL DEFAULT 'view_default',
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(owner_user_id, name)
);

CREATE INDEX IF NOT EXISTS idx_user_tables_owner ON user_tables(owner_user_id);

CREATE TABLE IF NOT EXISTS user_table_rows (
    id TEXT PRIMARY KEY,
    table_id TEXT NOT NULL REFERENCES user_tables(id) ON DELETE CASCADE,
    row_key TEXT,
    cells_json TEXT NOT NULL DEFAULT '{}',
    source_json TEXT NOT NULL DEFAULT '{}',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_table_rows_table ON user_table_rows(table_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_table_rows_key
    ON user_table_rows(table_id, row_key)
    WHERE row_key IS NOT NULL;
