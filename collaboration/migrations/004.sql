BEGIN;
SET LOCAL search_path = public, pg_catalog;

-- Keep the historical v1 constraints on both channels. Initializations are
-- always the first text record, and a CAS operation names its predecessor.
ALTER TABLE messages
    DROP CONSTRAINT messages_version_check,
    ADD CONSTRAINT messages_version_channel CHECK (
        version = 1 OR (channel = 'text' AND version BETWEEN 2 AND 11)
    ),
    ADD CONSTRAINT messages_structured_size CHECK (
        version < 5 OR octet_length(payload) <= 49152
    ),
    ADD CONSTRAINT messages_initial_or_change CHECK (
        version = 1 OR (seq = 1) = (version IN (2, 3, 5, 7))
    ),
    ADD CONSTRAINT messages_expected_revision CHECK (
        (version <> 6 AND version < 8)
        OR (seq <= CASE version WHEN 6 THEN 101 WHEN 10 THEN 4095 ELSE 4096 END
            AND left(op, 8) = lpad(to_hex(seq - 1), 8, '0'))
    );

COMMIT;
