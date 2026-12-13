CREATE TABLE IF NOT EXISTS email_templates (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    team_id TEXT REFERENCES teams(id) ON DELETE CASCADE,
    visibility TEXT NOT NULL DEFAULT 'private',
    team_access TEXT NOT NULL DEFAULT 'none',
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'custom',
    puck_data_json TEXT NOT NULL DEFAULT '{}',
    default_table_ref TEXT,
    schema_version INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_email_templates_owner ON email_templates(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_email_templates_team ON email_templates(team_id);
