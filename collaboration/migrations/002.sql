BEGIN;
SET LOCAL search_path = public, pg_catalog;

ALTER TABLE devices ADD UNIQUE (org, device, subject);

CREATE TABLE sessions (
    digest bytea PRIMARY KEY CHECK (octet_length(digest) = 32),
    org text COLLATE "C" NOT NULL,
    space text COLLATE "C" NOT NULL,
    doc text COLLATE "C" NOT NULL,
    device text COLLATE "C" NOT NULL,
    subject text COLLATE "C" NOT NULL,
    issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    expires_at timestamptz NOT NULL,
    CHECK (expires_at > issued_at AND expires_at <= issued_at + interval '15 minutes'),
    FOREIGN KEY (org, space, doc) REFERENCES documents,
    FOREIGN KEY (org, space, device) REFERENCES members,
    FOREIGN KEY (org, device, subject) REFERENCES devices (org, device, subject)
);

CREATE INDEX sessions_expiry ON sessions (expires_at);
COMMIT;
