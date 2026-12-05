-- Migration 0025: Connection Team Sharing
ALTER TABLE workbook_connections
    ADD COLUMN team_id TEXT REFERENCES teams(id) ON DELETE SET NULL;

ALTER TABLE workbook_connections
    ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private'
        CHECK (visibility IN ('private', 'team'));

ALTER TABLE workbook_connections
    ADD COLUMN team_access TEXT NOT NULL DEFAULT 'none'
        CHECK (team_access IN ('none', 'query', 'write'));

CREATE INDEX IF NOT EXISTS idx_wc_team ON workbook_connections(team_id);
