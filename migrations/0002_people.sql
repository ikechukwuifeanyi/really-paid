-- People who may sign in. Better Auth reads and writes person, sign_in, session, verification and
-- rate_limit; the names it uses are mapped in src/auth/auth.ts.

CREATE TABLE person (
    id             uuid PRIMARY KEY DEFAULT uuidv7(),
    name           text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
    email          text NOT NULL UNIQUE CHECK (email = lower(btrim(email)) AND length(email) <= 254),
    email_verified boolean NOT NULL DEFAULT false,
    image          text,
    role           text NOT NULL CHECK (role IN ('owner', 'staff')),
    disabled_at    timestamptz,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE person IS 'Never deleted, because the history names them. Turning one off ends their access.';

CREATE TABLE sign_in (
    id                       uuid PRIMARY KEY DEFAULT uuidv7(),
    person_id                uuid NOT NULL REFERENCES person,
    provider_id              text NOT NULL,
    account_id               text NOT NULL,
    password                 text,
    access_token             text,
    refresh_token            text,
    id_token                 text,
    access_token_expires_at  timestamptz,
    refresh_token_expires_at timestamptz,
    scope                    text,
    created_at               timestamptz NOT NULL DEFAULT now(),
    updated_at               timestamptz NOT NULL DEFAULT now(),
    UNIQUE (provider_id, account_id),
    UNIQUE (person_id, provider_id)
);

CREATE TABLE session (
    id         uuid PRIMARY KEY DEFAULT uuidv7(),
    person_id  uuid NOT NULL REFERENCES person,
    token      text NOT NULL UNIQUE,
    expires_at timestamptz NOT NULL,
    ip_address text,
    user_agent text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX session_person ON session (person_id);

CREATE TABLE verification (
    id         uuid PRIMARY KEY DEFAULT uuidv7(),
    identifier text NOT NULL,
    value      text NOT NULL,
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE rate_limit (
    id           uuid PRIMARY KEY DEFAULT uuidv7(),
    key          text NOT NULL UNIQUE,
    count        integer NOT NULL,
    last_request bigint NOT NULL
);

-- A link that works once: for a new person, or for one who needs a new password.
CREATE TABLE invite (
    id         uuid PRIMARY KEY DEFAULT uuidv7(),
    code_hash  bytea NOT NULL UNIQUE CHECK (octet_length(code_hash) = 32),
    role       text CHECK (role IN ('owner', 'staff')),
    person_id  uuid REFERENCES person,
    made_by    text NOT NULL CHECK (length(btrim(made_by)) > 0),
    made_at    timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    used_at    timestamptz,
    CHECK ((role IS NULL) <> (person_id IS NULL))
);
COMMENT ON COLUMN invite.code_hash IS 'Only the fingerprint is kept, so a stolen copy of the database opens nothing.';

GRANT SELECT, INSERT, UPDATE ON person, sign_in TO rp_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON session, verification, rate_limit TO rp_app;
GRANT SELECT, INSERT, UPDATE (used_at) ON invite TO rp_app;
