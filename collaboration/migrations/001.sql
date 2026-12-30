BEGIN;
SET LOCAL search_path = public, pg_catalog;

CREATE TABLE organizations (
    org text COLLATE "C" PRIMARY KEY CHECK (org ~ '^[A-Za-z0-9_-]{1,96}$')
);

CREATE TABLE spaces (
    org text COLLATE "C" REFERENCES organizations,
    space text COLLATE "C" CHECK (space ~ '^[A-Za-z0-9_-]{1,96}$'),
    epoch bigint NOT NULL DEFAULT 1 CHECK (epoch > 0),
    PRIMARY KEY (org, space)
);

CREATE TABLE documents (
    org text COLLATE "C",
    space text COLLATE "C",
    doc text COLLATE "C" CHECK (doc ~ '^[A-Za-z0-9_-]{1,96}$'),
    generation bigint NOT NULL DEFAULT 1 CHECK (generation > 0),
    head bigint NOT NULL DEFAULT 0 CHECK (head >= 0),
    comment_head bigint NOT NULL DEFAULT 0 CHECK (comment_head >= 0),
    PRIMARY KEY (org, space, doc),
    FOREIGN KEY (org, space) REFERENCES spaces
);

CREATE TABLE devices (
    org text COLLATE "C" REFERENCES organizations,
    device text COLLATE "C" CHECK (device ~ '^[A-Za-z0-9_-]{1,96}$'),
    subject text COLLATE "C" NOT NULL CHECK (subject ~ '^[A-Za-z0-9_-]{1,96}$'),
    public_key bytea NOT NULL CHECK (octet_length(public_key) = 32),
    PRIMARY KEY (org, device),
    UNIQUE (org, device, public_key)
);

CREATE TABLE members (
    org text COLLATE "C",
    space text COLLATE "C",
    device text COLLATE "C",
    role text NOT NULL CHECK (role IN ('admin', 'editor', 'commenter', 'reader')),
    revoked boolean NOT NULL DEFAULT false,
    PRIMARY KEY (org, space, device),
    FOREIGN KEY (org, space) REFERENCES spaces,
    FOREIGN KEY (org, device) REFERENCES devices
);

CREATE TABLE messages (
    org text COLLATE "C",
    space text COLLATE "C",
    doc text COLLATE "C",
    generation bigint CHECK (generation > 0),
    seq bigint CHECK (seq > 0),
    epoch bigint NOT NULL CHECK (epoch > 0),
    channel text NOT NULL CHECK (channel IN ('text', 'comment')),
    device text COLLATE "C" NOT NULL,
    op text COLLATE "C" NOT NULL CHECK (op ~ '^[a-f0-9]{64}$'),
    version integer NOT NULL DEFAULT 1 CHECK (version = 1),
    payload bytea NOT NULL CHECK (octet_length(payload) BETWEEN 29 AND 675000),
    signature bytea NOT NULL CHECK (octet_length(signature) = 64),
    public_key bytea NOT NULL CHECK (octet_length(public_key) = 32),
    PRIMARY KEY (org, space, doc, generation, channel, seq),
    UNIQUE (org, space, doc, generation, channel, epoch, device, op),
    FOREIGN KEY (org, space, doc) REFERENCES documents,
    FOREIGN KEY (org, space, device) REFERENCES members,
    FOREIGN KEY (org, device, public_key) REFERENCES devices (org, device, public_key)
);

COMMIT;
