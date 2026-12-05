-- Assistant agent: Cursor provider, per-provider model choice, structured message parts.

CREATE TABLE ai_credentials_v2 (
    id            TEXT PRIMARY KEY,
    user_id       TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    provider      TEXT NOT NULL
                  CHECK (provider IN ('openai', 'anthropic', 'openai_compatible', 'cursor')),
    base_url      TEXT,
    model         TEXT NOT NULL DEFAULT 'auto',
    key_encrypted BLOB NOT NULL,
    key_version   INTEGER NOT NULL DEFAULT 1,
    masked_key    TEXT NOT NULL,
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL,
    UNIQUE (user_id, provider)
);

INSERT INTO ai_credentials_v2 (
    id, user_id, provider, base_url, model, key_encrypted,
    key_version, masked_key, created_at, updated_at
)
SELECT id, user_id, provider, base_url, model, key_encrypted,
       key_version, masked_key, created_at, updated_at
FROM ai_credentials;

DROP TABLE ai_credentials;
ALTER TABLE ai_credentials_v2 RENAME TO ai_credentials;

CREATE TABLE IF NOT EXISTS ai_preferences (
    user_id    TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    provider   TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

ALTER TABLE ai_conversations ADD COLUMN provider TEXT;
ALTER TABLE ai_conversations ADD COLUMN model TEXT;
ALTER TABLE ai_messages ADD COLUMN parts_json TEXT;
