CREATE TABLE IF NOT EXISTS team_join_requests (
  id               TEXT PRIMARY KEY,
  team_id          TEXT NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
  user_id          TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  status           TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'canceled')),
  message          TEXT NOT NULL DEFAULT '' CHECK (length(message) <= 280),
  role             TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  rejection_reason TEXT,
  created_at       INTEGER NOT NULL,
  reviewed_at      INTEGER,
  reviewed_by      TEXT REFERENCES users (id)
);

CREATE UNIQUE INDEX IF NOT EXISTS team_join_requests_pending
  ON team_join_requests (team_id, user_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS team_join_requests_user ON team_join_requests (user_id);
CREATE INDEX IF NOT EXISTS team_join_requests_team ON team_join_requests (team_id, status);
