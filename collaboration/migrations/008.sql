BEGIN;
SET LOCAL search_path = public, pg_catalog;

-- Legacy fixtures authenticate with the device signing key. A scoped document
-- must always have a dedicated login key, even for its first connection.
ALTER TABLE documents
    ADD COLUMN scoped_login boolean NOT NULL DEFAULT false,
    ADD COLUMN document_slot smallint CHECK (document_slot BETWEEN 1 AND 4),
    ADD CHECK (scoped_login = (document_slot IS NOT NULL)),
    ADD UNIQUE (org, space, document_slot);

CREATE TABLE document_logins (
    org text COLLATE "C",
    space text COLLATE "C",
    doc text COLLATE "C",
    device text COLLATE "C",
    public_key bytea NOT NULL UNIQUE CHECK (octet_length(public_key) = 32),
    PRIMARY KEY (org, space, doc, device),
    FOREIGN KEY (org, space, doc) REFERENCES documents,
    FOREIGN KEY (org, space, device) REFERENCES members
);

COMMIT;
