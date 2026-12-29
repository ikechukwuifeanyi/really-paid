-- Providers' keys, sealed with a master key that the database never sees.

CREATE TABLE connection_key (
    id            uuid PRIMARY KEY DEFAULT uuidv7(),
    connection_id uuid NOT NULL REFERENCES connection,
    name          text NOT NULL CHECK (name ~ '^[a-zA-Z]{1,40}$'),
    sealed        bytea CHECK (octet_length(sealed) BETWEEN 30 AND 2100),
    made_by       text NOT NULL CHECK (length(btrim(made_by)) > 0),
    created_at    timestamptz NOT NULL DEFAULT now(),
    removed_at    timestamptz,
    -- Removing a key wipes it. What stays is that it existed, and who added it.
    CHECK ((sealed IS NULL) = (removed_at IS NOT NULL))
);
COMMENT ON TABLE connection_key IS 'A key the owner gave us. Unreadable without the master key, which is kept outside the database.';
CREATE UNIQUE INDEX connection_key_live ON connection_key (connection_id, name) WHERE removed_at IS NULL;

-- The app may wipe a key, but never put another in its place without a new line.
CREATE FUNCTION connection_key_only_wiped() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.removed_at IS NOT NULL OR NEW.sealed IS NOT NULL THEN
        RAISE EXCEPTION 'a key can only be removed';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER connection_key_only_wiped BEFORE UPDATE ON connection_key
    FOR EACH ROW EXECUTE FUNCTION connection_key_only_wiped();

GRANT SELECT, INSERT ON connection_key TO rp_app;
GRANT UPDATE (sealed, removed_at) ON connection_key TO rp_app;
