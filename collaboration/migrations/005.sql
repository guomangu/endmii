BEGIN;
SET LOCAL search_path = public, pg_catalog;

-- The snapshot author can differ from the author of the last message.
-- A later key epoch may also seal the same journal frontier.
CREATE TABLE snapshots (
    org text COLLATE "C",
    space text COLLATE "C",
    doc text COLLATE "C",
    generation bigint CHECK (generation > 0),
    channel text NOT NULL CHECK (channel = 'text'),
    frontier bigint NOT NULL CHECK (frontier > 0),
    device text COLLATE "C" NOT NULL,
    epoch bigint NOT NULL CHECK (epoch > 0),
    version integer NOT NULL CHECK (version = 1),
    payload bytea NOT NULL CHECK (octet_length(payload) BETWEEN 29 AND 675000),
    signature bytea NOT NULL CHECK (octet_length(signature) = 64),
    public_key bytea NOT NULL CHECK (octet_length(public_key) = 32),
    PRIMARY KEY (org, space, doc, generation, channel),
    FOREIGN KEY (org, space, doc, generation, channel, frontier)
        REFERENCES messages (org, space, doc, generation, channel, seq),
    FOREIGN KEY (org, space, device) REFERENCES members (org, space, device),
    FOREIGN KEY (org, device, public_key) REFERENCES devices (org, device, public_key)
);

COMMIT;
