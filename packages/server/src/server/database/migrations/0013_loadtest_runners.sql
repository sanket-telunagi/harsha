-- The 0010 draft tables were never used by any code; replace them.
DROP TABLE IF EXISTS loadtest_telemetry;
DROP TABLE IF EXISTS loadtest_jobs;

CREATE TABLE IF NOT EXISTS loadtest_runners (
  id               TEXT PRIMARY KEY NOT NULL,
  team_id          TEXT REFERENCES teams (id) ON DELETE CASCADE,
  name             TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  connection       TEXT NOT NULL CHECK (connection IN ('direct', 'tunnel')),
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
  CHECK (connection = 'tunnel' OR (host IS NOT NULL AND port IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_loadtest_runners_team ON loadtest_runners (team_id);

CREATE TABLE IF NOT EXISTS loadtest_runs (
  id                 TEXT PRIMARY KEY NOT NULL,
  runner_id          TEXT NOT NULL REFERENCES loadtest_runners (id) ON DELETE CASCADE,
  workspace_id       TEXT REFERENCES api_workspaces (id) ON DELETE SET NULL,
  name               TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  state              TEXT NOT NULL CHECK (state IN (
                       'starting', 'running', 'stopping', 'completed', 'failed', 'cancelled', 'lost'
                     )),
  script_encrypted   BLOB NOT NULL,
  vus                INTEGER NOT NULL,
  duration_seconds   INTEGER NOT NULL,
  remote_dir         TEXT,
  remote_pid         INTEGER,
  remote_start_ticks INTEGER,
  api_port           INTEGER,
  exit_code          INTEGER,
  thresholds_failed  INTEGER NOT NULL DEFAULT 0,
  summary_json       TEXT,
  log_tail           TEXT,
  error_message      TEXT,
  cancel_requested   INTEGER NOT NULL DEFAULT 0,
  key_version        INTEGER NOT NULL,
  created_by         TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  launch_session_id  TEXT,
  created_at         INTEGER NOT NULL,
  started_at         INTEGER,
  finished_at        INTEGER
);

CREATE INDEX IF NOT EXISTS idx_loadtest_runs_runner ON loadtest_runs (runner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_loadtest_runs_user ON loadtest_runs (created_by, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_loadtest_runs_active ON loadtest_runs (state)
  WHERE state IN ('starting', 'running', 'stopping');

CREATE TABLE IF NOT EXISTS loadtest_samples (
  run_id        TEXT NOT NULL REFERENCES loadtest_runs (id) ON DELETE CASCADE,
  at            INTEGER NOT NULL,
  vus           INTEGER NOT NULL DEFAULT 0,
  requests      INTEGER NOT NULL DEFAULT 0,
  rps           REAL NOT NULL DEFAULT 0,
  failed_rate   REAL NOT NULL DEFAULT 0,
  p50_ms        REAL,
  p90_ms        REAL,
  p95_ms        REAL,
  p99_ms        REAL,
  data_received INTEGER NOT NULL DEFAULT 0,
  data_sent     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (run_id, at)
);
