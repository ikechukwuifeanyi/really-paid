-- Orders. A change is a new version, so what an order said before can always be seen.

CREATE TABLE customer_order (
    id         uuid PRIMARY KEY,
    number     bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON COLUMN customer_order.id IS 'Made with the empty form, so sending it twice makes one order.';

CREATE TABLE order_version (
    id          uuid PRIMARY KEY DEFAULT uuidv7(),
    order_id    uuid NOT NULL REFERENCES customer_order,
    version     int NOT NULL CHECK (version > 0),
    customer    text NOT NULL CHECK (length(btrim(customer)) BETWEEN 1 AND 200),
    note        text CHECK (length(note) BETWEEN 1 AND 1000),
    currency    text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    total_minor bigint NOT NULL CHECK (total_minor > 0 AND total_minor < 1000000000000000),
    lines       int NOT NULL CHECK (lines BETWEEN 1 AND 200),
    cancelled   boolean NOT NULL DEFAULT false,
    made_by     text NOT NULL CHECK (length(btrim(made_by)) > 0),
    made_at     timestamptz NOT NULL DEFAULT now(),
    -- Two people changing the same version: the second is refused, not merged.
    UNIQUE (order_id, version)
);
COMMENT ON TABLE order_version IS 'Everything an order said at one moment. The highest version counts.';

CREATE TABLE order_line (
    version_id     uuid NOT NULL REFERENCES order_version,
    place          int NOT NULL CHECK (place > 0),
    what           text NOT NULL CHECK (length(btrim(what)) BETWEEN 1 AND 200),
    -- In thousandths, so half a carton is exact.
    quantity_milli bigint NOT NULL CHECK (quantity_milli > 0 AND quantity_milli <= 1000000000),
    price_minor    bigint NOT NULL CHECK (abs(price_minor) < 1000000000000000),
    amount_minor   bigint NOT NULL,
    PRIMARY KEY (version_id, place),
    CHECK (amount_minor = round(quantity_milli::numeric * price_minor / 1000))
);
COMMENT ON COLUMN order_line.price_minor IS 'For one. Below zero is a discount.';

-- Checked when everything is saved: the total is what its lines add up to, and none can be added later.
CREATE FUNCTION order_adds_up() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    wanted uuid := CASE TG_TABLE_NAME WHEN 'order_line' THEN (to_jsonb(NEW) ->> 'version_id')::uuid ELSE (to_jsonb(NEW) ->> 'id')::uuid END;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM order_version v
        JOIN LATERAL (SELECT count(*) AS lines, sum(amount_minor) AS total FROM order_line WHERE version_id = v.id) l ON true
        WHERE v.id = wanted AND v.lines = l.lines AND v.total_minor = l.total
    ) THEN
        RAISE EXCEPTION 'an order must add up to its lines' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER order_version_adds_up AFTER INSERT ON order_version
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION order_adds_up();
CREATE CONSTRAINT TRIGGER order_line_adds_up AFTER INSERT ON order_line
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION order_adds_up();

GRANT SELECT, INSERT ON customer_order, order_version, order_line TO rp_app;
