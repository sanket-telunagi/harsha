CREATE TABLE IF NOT EXISTS ide_projects (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    slug TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    template TEXT NOT NULL DEFAULT 'esm-python-uv',
    deployed_plugin_id TEXT,
    last_build_status TEXT,
    last_build_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (owner_user_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_ide_projects_owner_updated
    ON ide_projects (owner_user_id, updated_at DESC);
