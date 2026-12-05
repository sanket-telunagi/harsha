ALTER TABLE sequences ADD COLUMN team_id TEXT;
ALTER TABLE sequences ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private'
    CHECK (visibility IN ('private', 'team', 'public'));
ALTER TABLE sequences ADD COLUMN team_access TEXT NOT NULL DEFAULT 'none'
    CHECK (team_access IN ('none', 'read', 'write'));

CREATE INDEX IF NOT EXISTS idx_sequences_visibility ON sequences(visibility, team_id);

ALTER TABLE user_tables ADD COLUMN team_id TEXT;
ALTER TABLE user_tables ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private'
    CHECK (visibility IN ('private', 'team', 'public'));
ALTER TABLE user_tables ADD COLUMN team_access TEXT NOT NULL DEFAULT 'none'
    CHECK (team_access IN ('none', 'read', 'write'));

CREATE INDEX IF NOT EXISTS idx_user_tables_visibility ON user_tables(visibility, team_id);
