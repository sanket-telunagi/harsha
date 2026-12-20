-- Migration 0038: Per-user RBAC sharing for Notion Tables + Managed Marimo Package Registry

CREATE TABLE IF NOT EXISTS user_table_shares (
    id TEXT PRIMARY KEY,
    table_id TEXT NOT NULL REFERENCES user_tables(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    permission TEXT NOT NULL CHECK (permission IN ('read', 'write', 'admin')),
    granted_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (table_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_uts_user ON user_table_shares(user_id, table_id);
CREATE INDEX IF NOT EXISTS idx_uts_table ON user_table_shares(table_id);

CREATE TABLE IF NOT EXISTS notebook_packages (
    name TEXT PRIMARY KEY,
    spec TEXT NOT NULL,
    version TEXT NOT NULL DEFAULT '',
    installed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    installed_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    source TEXT NOT NULL DEFAULT 'uv'
);

CREATE INDEX IF NOT EXISTS idx_notebook_packages_updated ON notebook_packages(updated_at DESC);
