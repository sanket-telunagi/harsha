-- Migration 0016: Allow mysql and mariadb in workbook_connections engine check constraint
CREATE TABLE IF NOT EXISTS workbook_connections_new (
  id               TEXT PRIMARY KEY NOT NULL,
  owner_user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  engine           TEXT NOT NULL CHECK (engine IN ('couchbase', 'postgres', 'oracle', 'mysql', 'mariadb')),
  name             TEXT NOT NULL COLLATE NOCASE CHECK (length(name) BETWEEN 1 AND 64),
  config           TEXT NOT NULL CHECK (json_valid(config)),
  secret_encrypted BLOB NOT NULL,
  key_version      INTEGER NOT NULL,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  config_encrypted BLOB,
  UNIQUE (owner_user_id, name)
);

INSERT OR IGNORE INTO workbook_connections_new (
  id, owner_user_id, engine, name, config, secret_encrypted, key_version,
  created_at, updated_at, config_encrypted
)
SELECT
  id, owner_user_id, engine, name, config, secret_encrypted, key_version,
  created_at, updated_at, config_encrypted
FROM workbook_connections;

DROP TABLE workbook_connections;

ALTER TABLE workbook_connections_new RENAME TO workbook_connections;

CREATE INDEX IF NOT EXISTS idx_workbook_connections_owner
  ON workbook_connections (owner_user_id, updated_at DESC);
