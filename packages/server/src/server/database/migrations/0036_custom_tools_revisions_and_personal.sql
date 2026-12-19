-- Migration: 0036_custom_tools_revisions_and_personal.sql
-- Description: Allow nullable team_id on custom_tools for personal/teamless private tools
--              and add custom_tool_revisions for version control and diffing.

PRAGMA foreign_keys = OFF;

CREATE TABLE custom_tools_new (
    id                    TEXT PRIMARY KEY NOT NULL,
    owner_user_id         TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    team_id               TEXT REFERENCES teams (id) ON DELETE SET NULL,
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
    updated_at            INTEGER NOT NULL,
    grid_col_span         INTEGER NOT NULL DEFAULT 2,
    grid_row_span         INTEGER NOT NULL DEFAULT 2,
    default_launch_mode   TEXT NOT NULL DEFAULT 'glance'
                            CHECK (default_launch_mode IN ('glance', 'modal', 'new_tab'))
);

INSERT INTO custom_tools_new (
    id, owner_user_id, team_id, name, description, icon, visibility,
    layout_json, backend_script, variables_encrypted, variables_schema_json,
    key_version, created_at, updated_at, grid_col_span, grid_row_span, default_launch_mode
)
SELECT
    id, owner_user_id, team_id, name, description, icon, visibility,
    layout_json, backend_script, variables_encrypted, variables_schema_json,
    key_version, created_at, updated_at, grid_col_span, grid_row_span, default_launch_mode
FROM custom_tools;

DROP TABLE custom_tools;
ALTER TABLE custom_tools_new RENAME TO custom_tools;

CREATE INDEX IF NOT EXISTS idx_custom_tools_owner
    ON custom_tools (owner_user_id, visibility);

CREATE INDEX IF NOT EXISTS idx_custom_tools_team
    ON custom_tools (team_id, visibility);

CREATE TABLE IF NOT EXISTS custom_tool_revisions (
    id             TEXT PRIMARY KEY NOT NULL,
    tool_id        TEXT NOT NULL REFERENCES custom_tools (id) ON DELETE CASCADE,
    version        INTEGER NOT NULL,
    layout_json    TEXT NOT NULL,
    backend_script TEXT,
    commit_message TEXT NOT NULL DEFAULT '',
    created_by     TEXT REFERENCES users (id) ON DELETE SET NULL,
    created_at     INTEGER NOT NULL,
    UNIQUE (tool_id, version)
);

CREATE INDEX IF NOT EXISTS idx_custom_tool_revisions_tool
    ON custom_tool_revisions (tool_id, version DESC);

PRAGMA foreign_keys = ON;
