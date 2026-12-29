-- Mail that we fetch ourselves, from a mailbox the owner made for it.

CREATE TABLE mailbox (
    connection_id uuid PRIMARY KEY REFERENCES connection,
    validity      text CHECK (length(validity) BETWEEN 1 AND 20),
    last_uid      bigint NOT NULL DEFAULT 0 CHECK (last_uid >= 0),
    asked_at      timestamptz NOT NULL,
    worked_at     timestamptz,
    problem       text CHECK (problem ~ '^[a-zA-Z0-9_]{1,40}$')
);
COMMENT ON TABLE mailbox IS 'How far each mailbox was read. It is a bookmark, so it is changed in place and is no history.';
COMMENT ON COLUMN mailbox.validity IS 'The server''s own mark for its numbering. When it changes, the numbers mean other mail.';

GRANT SELECT, INSERT, UPDATE ON mailbox TO rp_app;
