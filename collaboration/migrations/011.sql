BEGIN;
SET LOCAL search_path = public, pg_catalog;

-- Retain a tombstone for every public key accepted by a dynamic space.
-- Replacing all logins in one transaction must not permit re-use of an
-- earlier login key, even in a different document or as a signing key.
CREATE TABLE drive_used_keys (
    public_key bytea PRIMARY KEY CHECK (octet_length(public_key)=32)
);
INSERT INTO drive_used_keys
    SELECT public_key FROM devices WHERE org ~ '^d_[a-f0-9]{32}$'
    UNION ALL
    SELECT public_key FROM document_logins WHERE org ~ '^d_[a-f0-9]{32}$';

CREATE FUNCTION public.record_drive_key() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    INSERT INTO public.drive_used_keys(public_key) VALUES (NEW.public_key);
    RETURN NEW;
END;
$$;

CREATE TRIGGER drive_signer_registered AFTER INSERT OR UPDATE OF public_key ON devices
FOR EACH ROW WHEN (NEW.org ~ '^d_[a-f0-9]{32}$')
EXECUTE FUNCTION public.record_drive_key();

CREATE TRIGGER drive_login_registered AFTER INSERT OR UPDATE OF public_key ON document_logins
FOR EACH ROW WHEN (NEW.org ~ '^d_[a-f0-9]{32}$')
EXECUTE FUNCTION public.record_drive_key();
COMMIT;
