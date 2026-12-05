CREATE TABLE IF NOT EXISTS api_workspaces (
  id                TEXT PRIMARY KEY NOT NULL,
  owner_user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  team_id           TEXT REFERENCES teams (id) ON DELETE SET NULL,
  team_access       TEXT NOT NULL DEFAULT 'none' CHECK (team_access IN ('none', 'read', 'write')),
  name              TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  content_encrypted BLOB NOT NULL,
  key_version       INTEGER NOT NULL,
  revision          INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  size_bytes        INTEGER NOT NULL CHECK (size_bytes >= 0),
  document_count    INTEGER NOT NULL DEFAULT 0,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  updated_by        TEXT REFERENCES users (id) ON DELETE SET NULL,
  CHECK (team_access = 'none' OR team_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_api_workspaces_owner
  ON api_workspaces (owner_user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_api_workspaces_team
  ON api_workspaces (team_id, updated_at DESC) WHERE team_access <> 'none';

CREATE TABLE IF NOT EXISTS api_workspace_secrets (
  workspace_id      TEXT NOT NULL REFERENCES api_workspaces (id) ON DELETE CASCADE,
  user_id           TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  secrets_encrypted BLOB NOT NULL,
  key_version       INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, user_id)
);

INSERT OR IGNORE INTO platform_settings (key, value, updated_at) VALUES
  ('allow_api_proxy_private_networks', 'false', 0);
