CREATE TABLE IF NOT EXISTS loadtest_jobs (
  id                  TEXT PRIMARY KEY,
  tunnel_id           TEXT NOT NULL REFERENCES tunnels (id) ON DELETE CASCADE,
  target_id           TEXT REFERENCES tunnel_targets (id) ON DELETE SET NULL,
  name                TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  script              TEXT NOT NULL,
  vus                 INTEGER NOT NULL DEFAULT 50 CHECK (vus BETWEEN 1 AND 50000),
  duration            TEXT NOT NULL DEFAULT '5m',
  state               TEXT NOT NULL DEFAULT 'pending'
                        CHECK (state IN ('pending', 'staging', 'running', 'completed', 'failed', 'cancelled')),
  target_host         TEXT NOT NULL,
  remote_pid          INTEGER,
  remote_pid_start_time INTEGER,
  remote_working_dir  TEXT,
  created_by          TEXT NOT NULL REFERENCES users (id),
  created_at          INTEGER NOT NULL,
  started_at          INTEGER,
  finished_at         INTEGER,
  error_message       TEXT
);
CREATE INDEX IF NOT EXISTS loadtest_jobs_tunnel ON loadtest_jobs (tunnel_id);
CREATE INDEX IF NOT EXISTS loadtest_jobs_state ON loadtest_jobs (state);

CREATE TABLE IF NOT EXISTS loadtest_telemetry (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id          TEXT NOT NULL REFERENCES loadtest_jobs (id) ON DELETE CASCADE,
  timestamp       INTEGER NOT NULL,
  rps             REAL NOT NULL DEFAULT 0.0,
  active_vus      INTEGER NOT NULL DEFAULT 0,
  p95_latency_ms  REAL NOT NULL DEFAULT 0.0,
  p99_latency_ms  REAL NOT NULL DEFAULT 0.0,
  error_rate      REAL NOT NULL DEFAULT 0.0,
  raw_arrow       BLOB
);
CREATE INDEX IF NOT EXISTS loadtest_telemetry_job_time ON loadtest_telemetry (job_id, timestamp);
