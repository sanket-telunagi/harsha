-- Load test projects: a tree of k6 scenarios, shared modules and data files,
-- plus named environments whose secret values stay sealed at rest.
CREATE TABLE IF NOT EXISTS loadtest_projects (
  id                TEXT PRIMARY KEY NOT NULL,
  owner_user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  team_id           TEXT REFERENCES teams (id) ON DELETE SET NULL,
  name              TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  description       TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  default_runner_id TEXT REFERENCES loadtest_runners (id) ON DELETE SET NULL,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_loadtest_projects_owner ON loadtest_projects (owner_user_id);
CREATE INDEX IF NOT EXISTS idx_loadtest_projects_team ON loadtest_projects (team_id);

CREATE TABLE IF NOT EXISTS loadtest_files (
  id         TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES loadtest_projects (id) ON DELETE CASCADE,
  path       TEXT NOT NULL CHECK (length(path) BETWEEN 1 AND 200),
  kind       TEXT NOT NULL CHECK (kind IN ('scenario', 'module', 'data')),
  content    TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (project_id, path)
);

CREATE TABLE IF NOT EXISTS loadtest_environments (
  id                TEXT PRIMARY KEY NOT NULL,
  project_id        TEXT NOT NULL REFERENCES loadtest_projects (id) ON DELETE CASCADE,
  name              TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 64),
  variables_json    TEXT NOT NULL CHECK (json_valid(variables_json)),
  secrets_encrypted BLOB NOT NULL,
  key_version       INTEGER NOT NULL,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  UNIQUE (project_id, name)
);

ALTER TABLE loadtest_runs ADD COLUMN project_id TEXT REFERENCES loadtest_projects (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_loadtest_runs_project ON loadtest_runs (project_id, created_at);
