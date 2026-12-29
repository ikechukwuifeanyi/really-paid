-- A person's yes to an order, exactly as it stood. A later version has no approval until someone gives it one.

CREATE TABLE order_approval (
    order_id    uuid NOT NULL,
    version     int NOT NULL,
    doubts      text[] NOT NULL,
    approved_by text NOT NULL CHECK (length(btrim(approved_by)) > 0),
    approved_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (order_id, version),
    FOREIGN KEY (order_id, version) REFERENCES order_version (order_id, version)
);
COMMENT ON COLUMN order_approval.doubts IS 'What did not agree with the lists, as the person saw it when they approved.';

CREATE FUNCTION approval_is_of_the_newest() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM (SELECT version, cancelled FROM order_version
            WHERE order_id = NEW.order_id ORDER BY version DESC LIMIT 1) o
        WHERE o.version = NEW.version AND NOT o.cancelled
    ) THEN
        RAISE EXCEPTION 'only the newest version of an open order can be approved' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER approval_is_of_the_newest BEFORE INSERT ON order_approval
    FOR EACH ROW EXECUTE FUNCTION approval_is_of_the_newest();

GRANT SELECT, INSERT ON order_approval TO rp_app;
