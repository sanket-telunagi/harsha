CREATE TABLE IF NOT EXISTS api_request_history (
  id                TEXT PRIMARY KEY NOT NULL,
  user_id           TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  workspace_id      TEXT NOT NULL REFERENCES api_workspaces (id) ON DELETE CASCADE,
  operation_key     TEXT,
  method            TEXT NOT NULL,
  status            INTEGER,
  error_code        TEXT,
  duration_ms       INTEGER NOT NULL,
  size_bytes        INTEGER NOT NULL DEFAULT 0,
  tunnel_target_id  TEXT,
  summary_encrypted BLOB NOT NULL,
  detail_encrypted  BLOB NOT NULL,
  key_version       INTEGER NOT NULL,
  created_at        INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_api_request_history_user_workspace
  ON api_request_history (user_id, workspace_id, created_at DESC);
