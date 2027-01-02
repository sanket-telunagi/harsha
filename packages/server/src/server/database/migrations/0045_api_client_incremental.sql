-- Additive hot columns on api_client_requests for zero-decrypt PATCH updates
-- and optional scoped content-addressed body blob offloading.
ALTER TABLE api_client_requests ADD COLUMN body_type TEXT NOT NULL DEFAULT 'none';
ALTER TABLE api_client_requests ADD COLUMN timeout_seconds REAL NOT NULL DEFAULT 30.0;
ALTER TABLE api_client_requests ADD COLUMN follow_redirects INTEGER NOT NULL DEFAULT 1;
ALTER TABLE api_client_requests ADD COLUMN tls_verify INTEGER NOT NULL DEFAULT 1;
ALTER TABLE api_client_requests ADD COLUMN route_mode TEXT;
ALTER TABLE api_client_requests ADD COLUMN tunnel_id TEXT;
ALTER TABLE api_client_requests ADD COLUMN tunnel_target_id TEXT;
ALTER TABLE api_client_requests ADD COLUMN body_blob_id TEXT;
ALTER TABLE api_client_requests ADD COLUMN schema_v INTEGER NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_api_client_requests_body_blob
  ON api_client_requests (body_blob_id) WHERE body_blob_id IS NOT NULL;
