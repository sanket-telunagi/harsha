-- Migration: 0020_custom_tools.sql
-- Description: Schema for custom tools, layout definitions, encrypted variables, and sharing permissions.

CREATE TABLE IF NOT EXISTS custom_tools (
    id                    TEXT PRIMARY KEY NOT NULL,
    owner_user_id         TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    team_id               TEXT NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    name                  TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
    description           TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 500),
    icon                  TEXT NOT NULL DEFAULT 'wrench' CHECK (length(icon) BETWEEN 1 AND 60),
    visibility            TEXT NOT NULL DEFAULT 'private'
                            CHECK (visibility IN ('private', 'shared', 'team', 'public')),
    layout_json           TEXT NOT NULL,
    backend_script        TEXT,
    variables_encrypted   BLOB,
    variables_schema_json TEXT NOT NULL DEFAULT '{}',
    key_version           INTEGER NOT NULL DEFAULT 1,
    created_at            INTEGER NOT NULL,
    updated_at            INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_custom_tools_owner
    ON custom_tools (owner_user_id, visibility);

CREATE INDEX IF NOT EXISTS idx_custom_tools_team
    ON custom_tools (team_id, visibility);

CREATE TABLE IF NOT EXISTS custom_tool_shares (
    id         TEXT,
    tool_id    TEXT NOT NULL REFERENCES custom_tools (id) ON DELETE CASCADE,
    user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    permission TEXT NOT NULL CHECK (permission IN ('read', 'edit')),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (tool_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_custom_tool_shares_user
    ON custom_tool_shares (user_id);
