BEGIN;
SET LOCAL search_path = public, pg_catalog;

-- The same synthetic subject may have an independent device in each Drive
-- organization. Keep the old uniqueness rule everywhere else. The sessions
-- FK still references (issuer,sub,org,subject), never just the browser sub.
ALTER TABLE oidc_identities DROP CONSTRAINT oidc_identities_pkey,
    ADD PRIMARY KEY (issuer, sub, org);
CREATE UNIQUE INDEX oidc_static_binding ON oidc_identities(issuer,sub)
    WHERE org !~ '^d_[a-f0-9]{32}$';

ALTER TABLE documents DROP CONSTRAINT documents_document_slot_check,
    ADD CHECK (document_slot BETWEEN 1 AND 4 OR
        (org ~ '^d_[a-f0-9]{32}$' AND document_slot BETWEEN 5 AND 64));

CREATE UNIQUE INDEX drive_unique_signer ON devices(public_key)
    WHERE org ~ '^d_[a-f0-9]{32}$';

CREATE TABLE drive_spaces (
    org text COLLATE "C" NOT NULL,
    space text COLLATE "C" CHECK (space ~ '^s_[a-f0-9]{32}$'),
    owner text COLLATE "C" NOT NULL CHECK (owner IN ('v1','v2')),
    label bytea NOT NULL CHECK (octet_length(label) BETWEEN 29 AND 512),
    CHECK (org = 'd_' || substr(space,3)),
    PRIMARY KEY (org,space),
    FOREIGN KEY (org,space) REFERENCES spaces
);

CREATE TABLE drive_documents (
    org text COLLATE "C",
    space text COLLATE "C",
    doc text COLLATE "C" CHECK (doc ~ '^[a-f0-9]{64}$'),
    label bytea NOT NULL CHECK (octet_length(label) BETWEEN 29 AND 512),
    PRIMARY KEY (org,space,doc),
    FOREIGN KEY (org,space) REFERENCES drive_spaces,
    FOREIGN KEY (org,space,doc) REFERENCES documents
);
COMMIT;
