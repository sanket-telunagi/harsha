CREATE TABLE IF NOT EXISTS schema_migrations (
  version    INTEGER PRIMARY KEY,
  name       TEXT    NOT NULL,
  applied_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS installation (
  id             INTEGER PRIMARY KEY CHECK (id = 1),
  created_at     INTEGER NOT NULL,
  initialized_at INTEGER
);

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL COLLATE NOCASE,
  full_name     TEXT NOT NULL CHECK (length(full_name) BETWEEN 1 AND 120),
  platform_role TEXT NOT NULL CHECK (platform_role IN ('admin', 'member')),
  status        TEXT NOT NULL CHECK (status IN ('setup', 'active', 'disabled')),
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users (email);

CREATE TABLE IF NOT EXISTS password_credentials (
  user_id       TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  password_hash TEXT NOT NULL CHECK (password_hash LIKE '$argon2id$%'),
  changed_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS totp_credentials (
  user_id          TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  secret_encrypted BLOB    NOT NULL,
  key_version      INTEGER NOT NULL,
  confirmed_at     INTEGER,
  last_used_step   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS recovery_codes (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  code_hash    TEXT NOT NULL,
  generated_at INTEGER NOT NULL,
  used_at      INTEGER
);
CREATE INDEX IF NOT EXISTS recovery_codes_user ON recovery_codes (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS recovery_codes_hash ON recovery_codes (user_id, code_hash);

CREATE TABLE IF NOT EXISTS teams (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL COLLATE NOCASE CHECK (length(name) BETWEEN 1 AND 80),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 200),
  status      TEXT NOT NULL CHECK (status IN ('active', 'archived')),
  created_by  TEXT NOT NULL REFERENCES users (id),
  created_at  INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS teams_name_active ON teams (name) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS team_members (
  team_id    TEXT NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('owner', 'member')),
  status     TEXT NOT NULL CHECK (status IN ('active', 'suspended')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, user_id)
);
CREATE INDEX IF NOT EXISTS team_members_user ON team_members (user_id);

CREATE TABLE IF NOT EXISTS sessions (
  id           TEXT PRIMARY KEY,
  token_hash   TEXT NOT NULL UNIQUE,
  stage        TEXT NOT NULL CHECK (stage IN ('setup', 'mfa', 'full')),
  user_id      TEXT REFERENCES users (id) ON DELETE CASCADE,
  team_id      TEXT REFERENCES teams (id),
  mfa_failures INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  revoked_at   INTEGER,
  user_agent   TEXT,
  client_ip    TEXT,
  CHECK (stage = 'setup' OR user_id IS NOT NULL),
  CHECK (stage = 'full' OR team_id IS NULL)
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS setup_tokens (
  id          TEXT PRIMARY KEY,
  token_hash  TEXT NOT NULL UNIQUE,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  consumed_at INTEGER,
  revoked_at  INTEGER
);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  issued_by   TEXT NOT NULL CHECK (issued_by IN ('email', 'cli')),
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE INDEX IF NOT EXISTS password_reset_tokens_user ON password_reset_tokens (user_id);

CREATE TABLE IF NOT EXISTS access_tokens (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  team_id      TEXT NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
  name         TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  token_hash   TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  scopes       TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER,
  expires_at   INTEGER NOT NULL,
  revoked_at   INTEGER
);
CREATE INDEX IF NOT EXISTS access_tokens_user ON access_tokens (user_id);

CREATE TABLE IF NOT EXISTS auth_attempts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  kind         TEXT NOT NULL CHECK (kind IN ('setup', 'sign_in', 'mfa', 'reset')),
  subject      TEXT NOT NULL,
  client_ip    TEXT NOT NULL,
  succeeded    INTEGER NOT NULL CHECK (succeeded IN (0, 1)),
  attempted_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_attempts_subject ON auth_attempts (kind, subject, attempted_at);
CREATE INDEX IF NOT EXISTS auth_attempts_ip ON auth_attempts (kind, client_ip, attempted_at);

CREATE TABLE IF NOT EXISTS audit_events (
  id            TEXT PRIMARY KEY,
  occurred_at   INTEGER NOT NULL,
  actor_user_id TEXT,
  team_id       TEXT,
  credential    TEXT,
  action        TEXT NOT NULL,
  outcome       TEXT NOT NULL CHECK (outcome IN ('success', 'denied', 'error')),
  request_id    TEXT NOT NULL,
  client_ip     TEXT,
  details_json  TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS audit_events_time ON audit_events (occurred_at);
