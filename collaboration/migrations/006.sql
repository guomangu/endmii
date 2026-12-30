BEGIN;
SET LOCAL search_path = public, pg_catalog;

-- Existing in-line snapshots remain valid. Never persist an endpoint or a URL.
ALTER TABLE snapshots
    ALTER COLUMN payload DROP NOT NULL,
    ADD COLUMN object_sha256 bytea CHECK (octet_length(object_sha256) = 32),
    ADD CONSTRAINT snapshot_one_source CHECK ((payload IS NULL) <> (object_sha256 IS NULL));

COMMIT;
