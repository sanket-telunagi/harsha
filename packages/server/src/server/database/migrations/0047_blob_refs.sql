-- Reference tracking for scoped content-addressed encrypted blobs.
CREATE TABLE IF NOT EXISTS blob_refs (
  blob_id     TEXT NOT NULL,
  owner_scope TEXT NOT NULL,
  ref_type    TEXT NOT NULL,
  ref_id      TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (blob_id, ref_type, ref_id)
);

CREATE INDEX IF NOT EXISTS idx_blob_refs_ref
  ON blob_refs (ref_type, ref_id);
