-- Allow 'local' runners and create loadtest_schedules
PRAGMA foreign_keys=OFF;

CREATE TABLE IF NOT EXISTS loadtest_runners_new (
  id               TEXT PRIMARY KEY NOT NULL,
  team_id          TEXT REFERENCES teams (id) ON DELETE CASCADE,
  name             TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  connection       TEXT NOT NULL CHECK (connection IN ('local', 'direct', 'tunnel')),
  target_id        TEXT REFERENCES tunnel_targets (id) ON DELETE SET NULL,
  host             TEXT,
  port             INTEGER,
  username         TEXT NOT NULL,
  auth_method      TEXT NOT NULL CHECK (auth_method IN ('password', 'key')),
  secret_encrypted BLOB NOT NULL,
  host_key         TEXT NOT NULL,
  config_json      TEXT NOT NULL,
  run_policy       TEXT NOT NULL DEFAULT 'team' CHECK (run_policy IN ('managers', 'team', 'everyone')),
  enabled          INTEGER NOT NULL DEFAULT 1,
  key_version      INTEGER NOT NULL,
  created_by       TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  CHECK (connection IN ('local', 'tunnel') OR (host IS NOT NULL AND port IS NOT NULL))
);

INSERT INTO loadtest_runners_new SELECT * FROM loadtest_runners;
DROP TABLE loadtest_runners;
ALTER TABLE loadtest_runners_new RENAME TO loadtest_runners;
CREATE INDEX IF NOT EXISTS idx_loadtest_runners_team ON loadtest_runners (team_id);

CREATE TABLE IF NOT EXISTS loadtest_schedules (
  id                       TEXT PRIMARY KEY NOT NULL,
  team_id                  TEXT REFERENCES teams (id) ON DELETE CASCADE,
  name                     TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  runner_id                TEXT NOT NULL REFERENCES loadtest_runners (id) ON DELETE CASCADE,
  workspace_id             TEXT REFERENCES api_workspaces (id) ON DELETE SET NULL,
  script_encrypted         BLOB NOT NULL,
  vus                      INTEGER NOT NULL,
  duration_seconds         INTEGER NOT NULL,
  cron_expression          TEXT,
  one_shot_at              INTEGER,
  enabled                  INTEGER NOT NULL DEFAULT 1,
  key_version              INTEGER NOT NULL DEFAULT 1,
  created_by               TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  last_run_at              INTEGER,
  next_run_at              INTEGER,
  created_at               INTEGER NOT NULL,
  updated_at               INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_loadtest_schedules_runner ON loadtest_schedules (runner_id);
CREATE INDEX IF NOT EXISTS idx_loadtest_schedules_next ON loadtest_schedules (enabled, next_run_at);

PRAGMA foreign_keys=ON;
