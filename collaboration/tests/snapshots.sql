-- Run after journal.rs. Reuse synthetic bytes only for checking storage constraints.
BEGIN;
SET LOCAL search_path = public, pg_catalog;
DO $$
DECLARE
    candidate snapshots%ROWTYPE;
    mutation text;
BEGIN
    INSERT INTO snapshots
    SELECT org,space,doc,generation,channel,seq,device,epoch,version,payload,signature,public_key
      FROM messages WHERE org='wire' AND space='shared' AND doc='note'
        AND generation=1 AND channel='text' AND seq=1 AND device='a'
      RETURNING * INTO STRICT candidate;
    BEGIN
        INSERT INTO snapshots SELECT candidate.*;
        RAISE EXCEPTION 'Duplicate snapshot allowed';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    INSERT INTO devices VALUES ('wire','outside','user_outside',candidate.public_key);
    FOREACH mutation IN ARRAY ARRAY[
        'frontier=2', 'generation=2', 'device=''outside''',
        'public_key=set_byte(public_key,0,get_byte(public_key,0) # 1)'
    ] LOOP
        BEGIN
            EXECUTE 'UPDATE snapshots SET ' || mutation || ' WHERE org=''wire''';
            RAISE EXCEPTION 'Foreign key missing for %', mutation;
        EXCEPTION WHEN foreign_key_violation THEN NULL;
        END;
    END LOOP;
    FOREACH mutation IN ARRAY ARRAY[
        'frontier=0', 'epoch=0', 'channel=''comment''', 'version=2',
        'signature=substring(signature for 63)', 'payload=substring(payload for 28)',
        'payload=NULL', 'object_sha256=repeat(''x'',32)::bytea',
        'payload=NULL,object_sha256=repeat(''x'',31)::bytea',
        'payload=repeat(''x'',675001)::bytea'
    ] LOOP
        BEGIN
            EXECUTE 'UPDATE snapshots SET ' || mutation || ' WHERE org=''wire''';
            RAISE EXCEPTION 'Check missing for %', mutation;
        EXCEPTION WHEN check_violation THEN NULL;
        END;
    END LOOP;
    UPDATE snapshots SET payload=repeat('x',29)::bytea WHERE org='wire';
    UPDATE snapshots SET payload=repeat('x',675000)::bytea WHERE org='wire';
    UPDATE snapshots SET payload=NULL, object_sha256=repeat('x',32)::bytea WHERE org='wire';
END $$;
ROLLBACK;
