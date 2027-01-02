-- Migration 0043: Encrypted DB-backed SMTP override (Option B)
CREATE TABLE IF NOT EXISTS smtp_settings (
  id                 INTEGER PRIMARY KEY CHECK (id = 1),
  enabled            INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  host               TEXT    NOT NULL DEFAULT '',
  port               INTEGER NOT NULL DEFAULT 587 CHECK (port BETWEEN 1 AND 65535),
  username           TEXT    NOT NULL DEFAULT '',
  password_encrypted BLOB,
  sender             TEXT    NOT NULL DEFAULT '',
  tls                INTEGER NOT NULL DEFAULT 1 CHECK (tls IN (0, 1)),
  key_version        INTEGER NOT NULL DEFAULT 1,
  updated_at         INTEGER NOT NULL DEFAULT 0,
  updated_by         TEXT    REFERENCES users (id) ON DELETE SET NULL
);
