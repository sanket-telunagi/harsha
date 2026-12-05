CREATE TABLE IF NOT EXISTS workbook_connections (
  id               TEXT PRIMARY KEY NOT NULL,
  owner_user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  engine           TEXT NOT NULL CHECK (engine IN ('couchbase')),
  name             TEXT NOT NULL COLLATE NOCASE CHECK (length(name) BETWEEN 1 AND 64),
  config           TEXT NOT NULL CHECK (json_valid(config)),
  secret_encrypted BLOB NOT NULL,
  key_version      INTEGER NOT NULL,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  UNIQUE (owner_user_id, name)
);

CREATE INDEX IF NOT EXISTS idx_workbook_connections_owner
  ON workbook_connections (owner_user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS workbook_connection_scripts (
  id            TEXT PRIMARY KEY NOT NULL,
  connection_id TEXT NOT NULL REFERENCES workbook_connections (id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title         TEXT NOT NULL,
  sql_text      TEXT NOT NULL DEFAULT '',
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_workbook_connection_scripts_connection
  ON workbook_connection_scripts (connection_id, owner_user_id, updated_at DESC);
