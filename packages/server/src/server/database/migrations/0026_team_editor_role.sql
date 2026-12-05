-- Migration 0026: Team Editor Role Triggers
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
