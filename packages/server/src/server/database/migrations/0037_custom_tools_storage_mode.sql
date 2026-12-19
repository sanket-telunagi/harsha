-- Migration: 0037_custom_tools_storage_mode.sql
-- Description: Adds storage_mode toggle ('notebook' default, or 'sqlite') and
--              optional notebook_source column for private DB-stored marimo apps.

ALTER TABLE custom_tools
    ADD COLUMN storage_mode TEXT NOT NULL DEFAULT 'notebook'
    CHECK (storage_mode IN ('notebook', 'sqlite'));

ALTER TABLE custom_tools
    ADD COLUMN notebook_source TEXT;
