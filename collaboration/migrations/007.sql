BEGIN;
ALTER TABLE public.spaces
    ADD COLUMN rotation_pending boolean NOT NULL DEFAULT false,
    ADD COLUMN rotation_xid xid8;

-- Fence even an OIDC login begun during the private rotation transaction.
CREATE FUNCTION public.mark_rotation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    NEW.rotation_xid := pg_current_xact_id();
    RETURN NEW;
END;
$$;

CREATE TRIGGER rotation_completed BEFORE UPDATE OF rotation_pending ON public.spaces
FOR EACH ROW WHEN (OLD.rotation_pending AND NOT NEW.rotation_pending)
EXECUTE FUNCTION public.mark_rotation();

CREATE INDEX sessions_space ON public.sessions(org, space);
COMMIT;
