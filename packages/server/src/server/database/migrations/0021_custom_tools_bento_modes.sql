-- Migration: 0021_custom_tools_bento_modes.sql
-- Description: Adds grid dimensions and default launch mode for Bento dashboard layout.

ALTER TABLE custom_tools ADD COLUMN grid_col_span INTEGER NOT NULL DEFAULT 2;
ALTER TABLE custom_tools ADD COLUMN grid_row_span INTEGER NOT NULL DEFAULT 2;
ALTER TABLE custom_tools ADD COLUMN default_launch_mode TEXT NOT NULL DEFAULT 'glance' CHECK (default_launch_mode IN ('glance', 'modal', 'new_tab'));
