CREATE TABLE IF NOT EXISTS tunnels (
  id              TEXT PRIMARY KEY,
  owner_team_id   TEXT REFERENCES teams (id),
  name            TEXT NOT NULL COLLATE NOCASE CHECK (length(name) BETWEEN 1 AND 80),
  description     TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 200),
  enabled         INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  keep_warm       INTEGER NOT NULL DEFAULT 0 CHECK (keep_warm IN (0, 1)),
  max_connections INTEGER NOT NULL DEFAULT 1 CHECK (max_connections BETWEEN 1 AND 4),
  max_channels    INTEGER NOT NULL DEFAULT 64 CHECK (max_channels BETWEEN 1 AND 512),
  created_by      TEXT NOT NULL REFERENCES users (id),
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  deleted_at      INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS tunnels_owner_name
  ON tunnels (coalesce(owner_team_id, ''), name) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS tunnel_hops (
  tunnel_id            TEXT NOT NULL REFERENCES tunnels (id) ON DELETE CASCADE,
  position             INTEGER NOT NULL CHECK (position BETWEEN 1 AND 4),
  host                 TEXT NOT NULL CHECK (length(host) BETWEEN 1 AND 253),
  port                 INTEGER NOT NULL DEFAULT 22 CHECK (port BETWEEN 1 AND 65535),
  username             TEXT NOT NULL CHECK (length(username) BETWEEN 1 AND 64),
  auth_method          TEXT NOT NULL CHECK (auth_method IN ('key', 'certificate', 'password')),
  secret_encrypted     BLOB NOT NULL,
  key_version          INTEGER NOT NULL,
  public_key_sha256    TEXT,
  host_key_policy      TEXT NOT NULL CHECK (host_key_policy IN ('pinned', 'ca')),
  host_key             TEXT NOT NULL,
  host_key_approved_by TEXT NOT NULL REFERENCES users (id),
  host_key_approved_at INTEGER NOT NULL,
  rotated_at           INTEGER NOT NULL,
  PRIMARY KEY (tunnel_id, position)
);

CREATE TABLE IF NOT EXISTS tunnel_targets (
  id                     TEXT PRIMARY KEY,
  tunnel_id              TEXT NOT NULL REFERENCES tunnels (id) ON DELETE CASCADE,
  name                   TEXT NOT NULL COLLATE NOCASE CHECK (length(name) BETWEEN 1 AND 80),
  description            TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 200),
  environment            TEXT NOT NULL DEFAULT '' CHECK (length(environment) <= 40),
  protocol               TEXT NOT NULL CHECK (protocol IN ('postgres', 'mysql', 'http', 'https', 'tcp')),
  target_host            TEXT NOT NULL CHECK (length(target_host) BETWEEN 1 AND 253),
  target_port            INTEGER NOT NULL CHECK (target_port BETWEEN 1 AND 65535),
  database_name          TEXT,
  tls_mode               TEXT NOT NULL DEFAULT 'prefer'
                           CHECK (tls_mode IN ('disable', 'prefer', 'require', 'verify_full')),
  tls_server_name        TEXT,
  request_policy         TEXT NOT NULL CHECK (request_policy IN ('none', 'team', 'everyone')),
  auto_access            TEXT NOT NULL DEFAULT 'none' CHECK (auto_access IN ('none', 'read', 'write')),
  allow_bastion_loopback INTEGER NOT NULL DEFAULT 0 CHECK (allow_bastion_loopback IN (0, 1)),
  allow_expose_local     INTEGER NOT NULL DEFAULT 0 CHECK (allow_expose_local IN (0, 1)),
  max_connections        INTEGER NOT NULL DEFAULT 16 CHECK (max_connections BETWEEN 1 AND 256),
  enabled                INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_by             TEXT NOT NULL REFERENCES users (id),
  created_at             INTEGER NOT NULL,
  updated_at             INTEGER NOT NULL,
  deleted_at             INTEGER
);
CREATE INDEX IF NOT EXISTS tunnel_targets_tunnel ON tunnel_targets (tunnel_id);
CREATE UNIQUE INDEX IF NOT EXISTS tunnel_targets_name
  ON tunnel_targets (tunnel_id, name) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS tunnel_target_credentials (
  target_id        TEXT NOT NULL REFERENCES tunnel_targets (id) ON DELETE CASCADE,
  access           TEXT NOT NULL CHECK (access IN ('read', 'write')),
  username         TEXT NOT NULL CHECK (length(username) BETWEEN 1 AND 128),
  secret_encrypted BLOB NOT NULL,
  key_version      INTEGER NOT NULL,
  rotated_at       INTEGER NOT NULL,
  PRIMARY KEY (target_id, access)
);

CREATE TABLE IF NOT EXISTS tunnel_target_shares (
  target_id  TEXT NOT NULL REFERENCES tunnel_targets (id) ON DELETE CASCADE,
  team_id    TEXT NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
  access     TEXT NOT NULL CHECK (access IN ('read', 'write')),
  granted_by TEXT NOT NULL REFERENCES users (id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  PRIMARY KEY (target_id, team_id)
);
CREATE INDEX IF NOT EXISTS tunnel_target_shares_team ON tunnel_target_shares (team_id);

CREATE TABLE IF NOT EXISTS tunnel_access_requests (
  id                 TEXT PRIMARY KEY,
  target_id          TEXT NOT NULL REFERENCES tunnel_targets (id) ON DELETE CASCADE,
  user_id            TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  access             TEXT NOT NULL CHECK (access IN ('read', 'write')),
  duration_seconds   INTEGER NOT NULL CHECK (duration_seconds BETWEEN 3600 AND 7776000),
  reason             TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 280),
  status             TEXT NOT NULL
                       CHECK (status IN ('pending', 'approved', 'rejected', 'canceled', 'expired')),
  granted_access     TEXT CHECK (granted_access IN ('read', 'write')),
  granted_expires_at INTEGER,
  review_note        TEXT CHECK (review_note IS NULL OR length(review_note) <= 280),
  created_at         INTEGER NOT NULL,
  pending_until      INTEGER NOT NULL,
  reviewed_at        INTEGER,
  reviewed_by        TEXT REFERENCES users (id),
  CHECK (status <> 'approved' OR (granted_access IS NOT NULL AND granted_expires_at IS NOT NULL)),
  CHECK (reviewed_by IS NULL OR reviewed_by <> user_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS tunnel_access_requests_pending
  ON tunnel_access_requests (target_id, user_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS tunnel_access_requests_user ON tunnel_access_requests (user_id, status);
CREATE INDEX IF NOT EXISTS tunnel_access_requests_target ON tunnel_access_requests (target_id, status);

CREATE TABLE IF NOT EXISTS tunnel_target_user_grants (
  target_id  TEXT NOT NULL REFERENCES tunnel_targets (id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  access     TEXT NOT NULL CHECK (access IN ('read', 'write')),
  source     TEXT NOT NULL CHECK (source IN ('request', 'direct')),
  request_id TEXT REFERENCES tunnel_access_requests (id),
  granted_by TEXT NOT NULL REFERENCES users (id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  PRIMARY KEY (target_id, user_id),
  CHECK (source = 'direct' OR (request_id IS NOT NULL AND expires_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS tunnel_target_user_grants_user ON tunnel_target_user_grants (user_id);
