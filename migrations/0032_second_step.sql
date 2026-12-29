-- A second step at sign-in: a code from an app on one's phone, after the password.

-- The library that checks passwords reads and writes these.
ALTER TABLE person ADD second_step boolean NOT NULL DEFAULT false;

CREATE TABLE second_step (
    id           uuid PRIMARY KEY DEFAULT uuidv7(),
    person_id    uuid NOT NULL UNIQUE REFERENCES person,
    secret       text NOT NULL,
    codes        text NOT NULL,
    proven       boolean NOT NULL DEFAULT false,
    wrong        int NOT NULL DEFAULT 0,
    locked_until timestamptz
);
COMMENT ON COLUMN second_step.secret IS 'Sealed with AUTH_SECRET, as the codes are.';
COMMENT ON COLUMN second_step.codes IS 'The codes for a lost phone that are left. Each works once.';
COMMENT ON COLUMN second_step.proven IS 'A first code from the phone was right. Until then nobody is asked for one.';

CREATE TABLE second_step_used (
    person_id uuid NOT NULL REFERENCES person,
    code_hash bytea NOT NULL CHECK (octet_length(code_hash) = 32),
    used_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (person_id, code_hash)
);
COMMENT ON TABLE second_step_used IS 'Codes used in the last minutes. A code seen over a shoulder must not work a second time.';

GRANT SELECT, INSERT, UPDATE, DELETE ON second_step TO rp_app;
GRANT SELECT, INSERT, DELETE ON second_step_used TO rp_app;
