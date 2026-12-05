-- Migration: 0023_custom_tool_packages.sql
-- Description: Package provenance for installed custom tools, and per-tool key/value storage.

CREATE TABLE IF NOT EXISTS custom_tool_packages (
    tool_id         TEXT PRIMARY KEY NOT NULL REFERENCES custom_tools (id) ON DELETE CASCADE,
    package_id      TEXT NOT NULL,
    package_version TEXT NOT NULL,
    source          TEXT NOT NULL,
    installed_at    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_custom_tool_packages_package
    ON custom_tool_packages (package_id);

-- Scoped to (tool, user): one user's runs never see another user's entries.
CREATE TABLE IF NOT EXISTS custom_tool_storage (
    tool_id    TEXT NOT NULL REFERENCES custom_tools (id) ON DELETE CASCADE,
    user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    key        TEXT NOT NULL CHECK (length(key) BETWEEN 1 AND 200),
    value_json TEXT NOT NULL CHECK (length(value_json) <= 1048576),
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (tool_id, user_id, key)
);

INSERT OR IGNORE INTO platform_settings (key, value, updated_at) VALUES
  ('allow_custom_tool_mcp', 'true', 0);
