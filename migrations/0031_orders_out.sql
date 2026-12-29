-- Approved orders going out to another program. The line is written together with the approval, so that
-- both exist or neither. It is there once for each version and place, and "there" is never taken back.

ALTER TABLE connection ADD takes_orders boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN connection.takes_orders IS 'Approved orders go out to it, and it tells us nothing.';

CREATE TABLE order_out (
    order_id      uuid NOT NULL,
    version       int NOT NULL,
    connection_id uuid NOT NULL REFERENCES connection,
    state         text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'there', 'refused', 'left')),
    made_at       timestamptz NOT NULL DEFAULT now(),
    next_at       timestamptz NOT NULL DEFAULT now(),
    tries         int NOT NULL DEFAULT 0,
    -- A write was started, and no clear answer came. It must be looked for before anything else.
    unsure        boolean NOT NULL DEFAULT false,
    problem       text CHECK (problem ~ '^[a-z_0-9]{1,40}$'),
    name          text CHECK (length(name) BETWEEN 1 AND 100),
    total_minor   bigint,
    done_at       timestamptz,
    PRIMARY KEY (order_id, version, connection_id),
    FOREIGN KEY (order_id, version) REFERENCES order_approval (order_id, version),
    CHECK ((state = 'there') = (name IS NOT NULL)),
    CHECK ((state = 'waiting') = (done_at IS NULL))
);
COMMENT ON COLUMN order_out.name IS 'What it is called there, such as the number of a draft.';
COMMENT ON COLUMN order_out.total_minor IS 'What it comes to there, if that is told. It should be our total.';
COMMENT ON COLUMN order_out.state IS 'refused: it surely is not there. left: it will not be sent.';
CREATE INDEX order_out_waiting ON order_out (connection_id, next_at) WHERE state = 'waiting';
CREATE INDEX order_out_place ON order_out (connection_id, made_at DESC);

CREATE FUNCTION order_out_stays() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.state = 'there' THEN
        RAISE EXCEPTION 'an order that is there stays there' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER order_out_stays BEFORE UPDATE ON order_out FOR EACH ROW EXECUTE FUNCTION order_out_stays();
CREATE TRIGGER say_changed AFTER INSERT OR UPDATE ON order_out FOR EACH ROW EXECUTE FUNCTION say_changed();

GRANT SELECT, INSERT ON order_out TO rp_app;
GRANT UPDATE (state, next_at, tries, unsure, problem, name, total_minor, done_at) ON order_out TO rp_app;
