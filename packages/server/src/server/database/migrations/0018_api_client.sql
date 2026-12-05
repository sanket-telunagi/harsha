-- Collections Table
CREATE TABLE IF NOT EXISTS api_client_collections (
  id                TEXT PRIMARY KEY NOT NULL,
  owner_user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  team_id           TEXT REFERENCES teams (id) ON DELETE SET NULL,
  team_access       TEXT NOT NULL DEFAULT 'none' CHECK (team_access IN ('none', 'read', 'write')),
  name              TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  description       TEXT,
  content_encrypted BLOB NOT NULL,
  key_version       INTEGER NOT NULL,
  revision          INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  updated_by        TEXT REFERENCES users (id) ON DELETE SET NULL,
  CHECK (team_access = 'none' OR team_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_api_client_collections_owner
  ON api_client_collections (owner_user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_api_client_collections_team
  ON api_client_collections (team_id, updated_at DESC) WHERE team_access <> 'none';

-- Requests Table
CREATE TABLE IF NOT EXISTS api_client_requests (
  id                TEXT PRIMARY KEY NOT NULL,
  collection_id     TEXT NOT NULL REFERENCES api_client_collections (id) ON DELETE CASCADE,
  owner_user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  folder            TEXT,
  name              TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  method            TEXT NOT NULL CHECK (method IN ('GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS')),
  url               TEXT NOT NULL,
  data_encrypted    BLOB NOT NULL,
  key_version       INTEGER NOT NULL,
  sort_order        INTEGER NOT NULL DEFAULT 0,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_api_client_requests_collection
  ON api_client_requests (collection_id, sort_order ASC, created_at ASC);

-- Environments Table
CREATE TABLE IF NOT EXISTS api_client_environments (
  id                TEXT PRIMARY KEY NOT NULL,
  owner_user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  team_id           TEXT REFERENCES teams (id) ON DELETE SET NULL,
  team_access       TEXT NOT NULL DEFAULT 'none' CHECK (team_access IN ('none', 'read', 'write')),
  name              TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  variables_encrypted BLOB NOT NULL,
  key_version       INTEGER NOT NULL,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  CHECK (team_access = 'none' OR team_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_api_client_environments_owner
  ON api_client_environments (owner_user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_api_client_environments_team
  ON api_client_environments (team_id, updated_at DESC) WHERE team_access <> 'none';

-- Environment Secrets Table (per user private encrypted vault)
CREATE TABLE IF NOT EXISTS api_client_environment_secrets (
  environment_id    TEXT NOT NULL REFERENCES api_client_environments (id) ON DELETE CASCADE,
  user_id           TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  secrets_encrypted BLOB NOT NULL,
  key_version       INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  PRIMARY KEY (environment_id, user_id)
);

-- Execution History Table
CREATE TABLE IF NOT EXISTS api_client_history (
  id                TEXT PRIMARY KEY NOT NULL,
  user_id           TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  collection_id     TEXT REFERENCES api_client_collections (id) ON DELETE SET NULL,
  request_id        TEXT REFERENCES api_client_requests (id) ON DELETE SET NULL,
  method            TEXT NOT NULL,
  url               TEXT NOT NULL,
  status            INTEGER,
  duration_ms       INTEGER NOT NULL,
  size_bytes        INTEGER NOT NULL DEFAULT 0,
  error_code        TEXT,
  detail_encrypted  BLOB NOT NULL,
  key_version       INTEGER NOT NULL,
  created_at        INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_api_client_history_user
  ON api_client_history (user_id, created_at DESC);
