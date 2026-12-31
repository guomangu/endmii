BEGIN;
ALTER TABLE public.drive_documents
    ADD COLUMN revision bigint NOT NULL DEFAULT 1 CHECK (revision BETWEEN 1 AND 9007199254740991),
    ADD COLUMN trashed boolean NOT NULL DEFAULT false,
    ADD COLUMN metadata bytea CHECK (octet_length(metadata) BETWEEN 29 AND 1024);
COMMIT;
