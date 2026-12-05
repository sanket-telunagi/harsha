-- Migration 0009: Add encrypted blob columns for connection configurations and scripts
ALTER TABLE workbook_connections ADD COLUMN config_encrypted BLOB;
ALTER TABLE workbook_connection_scripts ADD COLUMN sql_text_encrypted BLOB;
