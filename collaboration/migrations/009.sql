BEGIN;
CREATE TABLE public.invitations (
    org text COLLATE "C",
    space text COLLATE "C",
    device text COLLATE "C" CHECK (device='guest'),
    subject text COLLATE "C" NOT NULL,
    public_key bytea NOT NULL,
    epoch bigint NOT NULL CHECK (epoch>0),
    role text NOT NULL DEFAULT 'commenter' CHECK (role='commenter'),
    digest bytea NOT NULL UNIQUE CHECK (octet_length(digest)=32),
    expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '15 minutes',
    PRIMARY KEY (org,space,device),
    FOREIGN KEY (org,space) REFERENCES public.spaces,
    FOREIGN KEY (org,device,subject) REFERENCES public.devices(org,device,subject),
    FOREIGN KEY (org,device,public_key) REFERENCES public.devices(org,device,public_key)
);
COMMIT;
