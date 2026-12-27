-- Add hashed webhook trigger support to scheduled_jobs (raw token returned once on rotate).
ALTER TABLE scheduled_jobs ADD COLUMN webhook_enabled INTEGER NOT NULL DEFAULT 0 CHECK(webhook_enabled IN (0, 1));
ALTER TABLE scheduled_jobs ADD COLUMN webhook_token_hash TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_scheduled_jobs_webhook_hash
  ON scheduled_jobs (webhook_token_hash)
  WHERE webhook_token_hash IS NOT NULL;
