-- Migration 0042: Rebuild team_members CHECK constraint to allow 'editor' role
-- Migration 0026 added triggers for 'editor', but left the 0001 table CHECK
-- constraint as ('owner', 'member'), causing INSERT/UPDATE of 'editor' to fail.
PRAGMA foreign_keys = OFF;

DROP TRIGGER IF EXISTS chk_team_members_role_insert;
DROP TRIGGER IF EXISTS chk_team_members_role_update;

CREATE TABLE team_members_new (
  team_id    TEXT NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('owner', 'editor', 'member')),
  status     TEXT NOT NULL CHECK (status IN ('active', 'suspended')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, user_id)
);

INSERT INTO team_members_new (team_id, user_id, role, status, created_at)
SELECT team_id, user_id, role, status, created_at FROM team_members;

DROP TABLE team_members;
ALTER TABLE team_members_new RENAME TO team_members;

CREATE INDEX IF NOT EXISTS team_members_user ON team_members (user_id);

CREATE TRIGGER IF NOT EXISTS chk_team_members_role_insert
BEFORE INSERT ON team_members
BEGIN
    SELECT CASE
        WHEN NEW.role NOT IN ('owner', 'editor', 'member')
        THEN RAISE(ABORT, 'invalid team role: must be owner, editor, or member')
    END;
END;

CREATE TRIGGER IF NOT EXISTS chk_team_members_role_update
BEFORE UPDATE OF role ON team_members
BEGIN
    SELECT CASE
        WHEN NEW.role NOT IN ('owner', 'editor', 'member')
        THEN RAISE(ABORT, 'invalid team role: must be owner, editor, or member')
    END;
END;
