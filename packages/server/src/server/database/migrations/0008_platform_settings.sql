CREATE TABLE IF NOT EXISTS platform_settings (
  key        TEXT PRIMARY KEY NOT NULL,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO platform_settings (key, value, updated_at) VALUES
  ('allow_personal_workbook', 'true', 0),
  ('allow_create_team', 'false', 0),
  ('default_landing_page', 'account', 0);
