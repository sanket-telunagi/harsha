CREATE TABLE IF NOT EXISTS generated_datasets (
    owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    produced_at TEXT NOT NULL,
    summary_json TEXT NOT NULL,
    dataset_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (owner_user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_generated_datasets_owner_produced
    ON generated_datasets(owner_user_id, produced_at DESC);
