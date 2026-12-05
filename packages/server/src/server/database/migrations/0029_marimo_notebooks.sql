-- Migration 0029: Marimo Notebooks, Storage Metadata & Share Permissions
CREATE TABLE IF NOT EXISTS marimo_notebooks (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'team')),
    team_access TEXT NOT NULL DEFAULT 'none' CHECK (team_access IN ('none', 'run', 'editors_edit', 'edit')),
    default_mode TEXT NOT NULL DEFAULT 'edit' CHECK (default_mode IN ('edit', 'run')),
    pinned_connection_ids TEXT NOT NULL DEFAULT '[]',
    tags_json TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_opened_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_mn_owner ON marimo_notebooks(owner_user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_mn_team ON marimo_notebooks(team_id, visibility);

CREATE TABLE IF NOT EXISTS marimo_notebook_shares (
    id TEXT PRIMARY KEY,
    notebook_id TEXT NOT NULL REFERENCES marimo_notebooks(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    permission TEXT NOT NULL CHECK (permission IN ('run', 'edit')),
    granted_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (notebook_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_mns_user ON marimo_notebook_shares(user_id, notebook_id);
CREATE INDEX IF NOT EXISTS idx_mns_nb ON marimo_notebook_shares(notebook_id);
