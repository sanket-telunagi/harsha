CREATE TABLE IF NOT EXISTS private_workbook_databases (
  id TEXT PRIMARY KEY NOT NULL,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (owner_user_id, name)
);

CREATE INDEX IF NOT EXISTS idx_private_workbook_databases_owner
  ON private_workbook_databases(owner_user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS private_workbook_scripts (
  id TEXT PRIMARY KEY NOT NULL,
  database_id TEXT NOT NULL REFERENCES private_workbook_databases(id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  sql_text TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_private_workbook_scripts_database
  ON private_workbook_scripts(database_id, owner_user_id, updated_at DESC);