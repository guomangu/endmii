BEGIN;
SET LOCAL search_path = public, pg_catalog;

-- Provisioned out of band. Compare both OIDC identifiers exactly.
CREATE TABLE oidc_identities (
    issuer text COLLATE "C" CHECK (octet_length(issuer) BETWEEN 1 AND 512),
    sub text COLLATE "C" CHECK (octet_length(sub) BETWEEN 1 AND 255),
    org text COLLATE "C" NOT NULL REFERENCES organizations,
    subject text COLLATE "C" NOT NULL CHECK (subject ~ '^[A-Za-z0-9_-]{1,96}$'),
    PRIMARY KEY (issuer, sub),
    UNIQUE (issuer, sub, org, subject)
);

-- Legacy local fixtures have neither field. Deleting a binding invalidates
-- its issued sessions and never remaps them to a new identity.
ALTER TABLE sessions
    ADD COLUMN oidc_issuer text COLLATE "C",
    ADD COLUMN oidc_sub text COLLATE "C",
    ADD CHECK ((oidc_issuer IS NULL) = (oidc_sub IS NULL)),
    ADD FOREIGN KEY (oidc_issuer, oidc_sub, org, subject)
        REFERENCES oidc_identities (issuer, sub, org, subject) ON DELETE CASCADE;
CREATE INDEX sessions_identity ON sessions (oidc_issuer, oidc_sub);

COMMIT;
