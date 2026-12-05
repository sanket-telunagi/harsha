-- Migration: 0022_scheduler_and_crons.sql
-- Description: Universal Scheduler and Cron Engine tables for Tester
PRAGMA foreign_keys = OFF;

-- 1. Master Scheduled Jobs Table
CREATE TABLE IF NOT EXISTS scheduled_jobs (
  id                          TEXT PRIMARY KEY NOT NULL,
  team_id                     TEXT REFERENCES teams(id) ON DELETE CASCADE,
  name                        TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 140),
  description                 TEXT,
  subsystem                   TEXT NOT NULL CHECK(subsystem IN (
                                'api_client', 
                                'database', 
                                'loadtest', 
                                'custom_tool', 
                                'tunnel', 
                                'marimo'
                              )),
  target_id                   TEXT,
  config_encrypted            BLOB NOT NULL,
  cron_expression             TEXT,
  timezone                    TEXT NOT NULL DEFAULT 'UTC',
  one_shot_at                 INTEGER,
  enabled                     INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)),
  catchup_policy              TEXT NOT NULL DEFAULT 'coalesce' CHECK(catchup_policy IN (
                                'coalesce', 
                                'skip', 
                                'run_all'
                              )),
  concurrency_policy          TEXT NOT NULL DEFAULT 'forbid' CHECK(concurrency_policy IN (
                                'allow', 
                                'forbid', 
                                'replace'
                              )),
  max_retries                 INTEGER NOT NULL DEFAULT 0 CHECK(max_retries BETWEEN 0 AND 10),
  retry_delay_seconds         INTEGER NOT NULL DEFAULT 60 CHECK(retry_delay_seconds >= 1),
  timeout_seconds             INTEGER NOT NULL DEFAULT 300 CHECK(timeout_seconds BETWEEN 1 AND 86400),
  last_run_at                 INTEGER,
  last_run_status             TEXT CHECK(last_run_status IN (
                                'success', 
                                'failure', 
                                'timeout', 
                                'cancelled', 
                                'misfired'
                              )),
  next_run_at                 INTEGER,
  locked_until                INTEGER,
  locked_by                   TEXT,
  key_version                 INTEGER NOT NULL DEFAULT 1,
  created_by                  TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at                  INTEGER NOT NULL,
  updated_at                  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scheduled_jobs_next_run 
  ON scheduled_jobs (enabled, next_run_at) 
  WHERE enabled = 1;

CREATE INDEX IF NOT EXISTS idx_scheduled_jobs_team_subsystem 
  ON scheduled_jobs (team_id, subsystem);

-- 2. Execution Run History Table
CREATE TABLE IF NOT EXISTS job_runs (
  id                          TEXT PRIMARY KEY NOT NULL,
  job_id                      TEXT NOT NULL REFERENCES scheduled_jobs(id) ON DELETE CASCADE,
  team_id                     TEXT REFERENCES teams(id) ON DELETE CASCADE,
  subsystem                   TEXT NOT NULL,
  trigger_type                TEXT NOT NULL CHECK(trigger_type IN (
                                'cron', 
                                'manual', 
                                'webhook', 
                                'retry'
                              )),
  status                      TEXT NOT NULL DEFAULT 'pending' CHECK(status IN (
                                'pending', 
                                'running', 
                                'success', 
                                'failure', 
                                'timeout', 
                                'cancelled', 
                                'misfired'
                              )),
  attempt                     INTEGER NOT NULL DEFAULT 1,
  worker_id                   TEXT,
  scheduled_at                INTEGER NOT NULL,
  started_at                  INTEGER,
  finished_at                 INTEGER,
  duration_ms                 INTEGER,
  exit_code                   INTEGER,
  summary_json                TEXT,
  error_message               TEXT,
  error_stack                 TEXT,
  locked_until                INTEGER,
  created_at                  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_job_runs_claim_queue 
  ON job_runs (status, scheduled_at) 
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_job_runs_job_timeline 
  ON job_runs (job_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_job_runs_retention_sweep 
  ON job_runs (status, created_at);

-- 3. Execution Log Streaming Table
CREATE TABLE IF NOT EXISTS job_run_logs (
  id                          INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id                      TEXT NOT NULL REFERENCES job_runs(id) ON DELETE CASCADE,
  seq                         INTEGER NOT NULL,
  timestamp                   INTEGER NOT NULL,
  level                       TEXT NOT NULL CHECK(level IN (
                                'DEBUG', 
                                'INFO', 
                                'WARN', 
                                'ERROR', 
                                'STDOUT', 
                                'STDERR'
                              )),
  message                     TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_job_run_logs_stream 
  ON job_run_logs (run_id, seq);

-- 4. Job Alerts Table
CREATE TABLE IF NOT EXISTS job_alerts (
  id                          TEXT PRIMARY KEY NOT NULL,
  job_id                      TEXT NOT NULL REFERENCES scheduled_jobs(id) ON DELETE CASCADE,
  channel                     TEXT NOT NULL CHECK(channel IN (
                                'email', 
                                'webhook', 
                                'slack', 
                                'discord'
                              )),
  destination                 TEXT NOT NULL CHECK(length(destination) BETWEEN 3 AND 500),
  secret_encrypted            BLOB,
  notify_on_failure           INTEGER NOT NULL DEFAULT 1 CHECK(notify_on_failure IN (0, 1)),
  notify_on_recovery          INTEGER NOT NULL DEFAULT 1 CHECK(notify_on_recovery IN (0, 1)),
  notify_on_misfire           INTEGER NOT NULL DEFAULT 0 CHECK(notify_on_misfire IN (0, 1)),
  consecutive_failures_threshold INTEGER NOT NULL DEFAULT 1 CHECK(consecutive_failures_threshold >= 1),
  enabled                     INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)),
  created_at                  INTEGER NOT NULL,
  updated_at                  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_job_alerts_job 
  ON job_alerts (job_id, enabled);

PRAGMA foreign_keys = ON;
