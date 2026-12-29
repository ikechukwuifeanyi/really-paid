-- The owner's own lists: customers, products with prices, and unpaid balances. A list comes from a file,
-- and a new file takes the place of the whole list. Undoing it brings back the one before, untouched.

CREATE TABLE import_file (
    id          uuid PRIMARY KEY DEFAULT uuidv7(),
    kind        text NOT NULL CHECK (kind IN ('customers', 'products', 'balances')),
    body        bytea NOT NULL CHECK (octet_length(body) BETWEEN 1 AND 10485760),
    fingerprint bytea NOT NULL GENERATED ALWAYS AS (sha256(body)) STORED,
    saved_by    text NOT NULL CHECK (length(btrim(saved_by)) > 0),
    saved_at    timestamptz NOT NULL DEFAULT now(),
    UNIQUE (kind, fingerprint),
    UNIQUE (id, kind)
);
COMMENT ON TABLE import_file IS 'The file as it came. Nothing in it is used until the owner accepts it.';
CREATE INDEX import_file_saved ON import_file (saved_at);

CREATE TABLE list_import (
    id        uuid PRIMARY KEY DEFAULT uuidv7(),
    number    bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
    kind      text NOT NULL,
    file_id   uuid NOT NULL,
    columns   text[] NOT NULL,
    lines     int NOT NULL CHECK (lines BETWEEN 1 AND 10000),
    made_by   text NOT NULL CHECK (length(btrim(made_by)) > 0),
    made_at   timestamptz NOT NULL DEFAULT now(),
    undone_by text CHECK (length(btrim(undone_by)) > 0),
    undone_at timestamptz,
    CHECK ((undone_by IS NULL) = (undone_at IS NULL)),
    UNIQUE (id, kind),
    FOREIGN KEY (file_id, kind) REFERENCES import_file (id, kind)
);
COMMENT ON TABLE list_import IS 'One accepted file. The newest that is not undone is the list in use.';
CREATE INDEX list_import_in_use ON list_import (kind, number DESC) WHERE undone_at IS NULL;
CREATE TRIGGER keep_undo BEFORE UPDATE ON list_import FOR EACH ROW EXECUTE FUNCTION keep_undo();

CREATE TABLE list_line (
    import_id    uuid NOT NULL,
    place        int NOT NULL CHECK (place > 0),
    kind         text NOT NULL,
    name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
    phone        text CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
    code         text CHECK (length(btrim(code)) BETWEEN 1 AND 60),
    unit         text CHECK (length(btrim(unit)) BETWEEN 1 AND 60),
    currency     text NOT NULL DEFAULT 'NGN' CHECK (currency ~ '^[A-Z]{3}$'),
    amount_minor bigint CHECK (amount_minor > 0 AND amount_minor < 1000000000000000),
    PRIMARY KEY (import_id, place),
    FOREIGN KEY (import_id, kind) REFERENCES list_import (id, kind),
    CHECK (phone IS NULL OR kind = 'customers'),
    CHECK ((code IS NULL AND unit IS NULL) OR kind = 'products'),
    CHECK (CASE kind WHEN 'customers' THEN amount_minor IS NULL WHEN 'balances' THEN amount_minor IS NOT NULL ELSE true END)
);
COMMENT ON COLUMN list_line.amount_minor IS 'A product''s price, or what a customer owes.';

-- An import is whole when it is saved, and nothing can be added to it later.
CREATE FUNCTION import_is_whole() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.lines <> (SELECT count(*) FROM list_line WHERE import_id = NEW.id) THEN
        RAISE EXCEPTION 'an import must have all its lines' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER import_is_whole AFTER INSERT ON list_import
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION import_is_whole();

CREATE FUNCTION import_is_closed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM (SELECT DISTINCT import_id FROM fresh) f
        JOIN list_import i ON i.id = f.import_id WHERE i.made_at <> now()) THEN
        RAISE EXCEPTION 'an import can''t be added to later' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END $$;
CREATE TRIGGER import_is_closed AFTER INSERT ON list_line
    REFERENCING NEW TABLE AS fresh FOR EACH STATEMENT EXECUTE FUNCTION import_is_closed();

GRANT SELECT, INSERT ON import_file, list_import, list_line TO rp_app;
GRANT UPDATE (undone_by, undone_at) ON list_import TO rp_app;
