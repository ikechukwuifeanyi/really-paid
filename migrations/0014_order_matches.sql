-- Which payment is for which order, and how much of it. One payment can be split between orders, and
-- an order can be paid in parts.

CREATE TABLE order_match (
    id           uuid PRIMARY KEY DEFAULT uuidv7(),
    order_id     uuid NOT NULL REFERENCES customer_order,
    payment_id   uuid NOT NULL,
    currency     text NOT NULL,
    amount_minor bigint NOT NULL CHECK (amount_minor > 0),
    matched_by   text NOT NULL CHECK (length(btrim(matched_by)) > 0),
    matched_at   timestamptz NOT NULL DEFAULT now(),
    undone_by    text CHECK (length(btrim(undone_by)) > 0),
    undone_at    timestamptz,
    CHECK ((undone_by IS NULL) = (undone_at IS NULL)),
    FOREIGN KEY (payment_id, currency) REFERENCES payment (id, currency)
);
COMMENT ON TABLE order_match IS 'How much of a payment is for an order. Undoing keeps the row.';
CREATE INDEX order_match_order ON order_match (order_id);
CREATE INDEX order_match_payment ON order_match (payment_id) WHERE undone_at IS NULL;

CREATE TRIGGER keep_undo BEFORE UPDATE ON order_match FOR EACH ROW EXECUTE FUNCTION keep_undo();

-- What is really there of each payment, and how much of it is still for no order.
CREATE VIEW payment_free AS
SELECT n.id, n.currency, greatest(n.amount_minor - n.reversed_minor, 0) AS left_minor,
       greatest(n.amount_minor - n.reversed_minor - m.matched, 0)::bigint AS free_minor
FROM payment_now n
CROSS JOIN LATERAL (SELECT coalesce(sum(amount_minor), 0) AS matched FROM order_match
    WHERE payment_id = n.id AND undone_at IS NULL) m;

CREATE FUNCTION match_fits() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    -- The lock that joining holds: two matches at once could each miss the other.
    PERFORM pg_advisory_xact_lock(7265618);
    IF NOT EXISTS (SELECT 1 FROM payment_free WHERE id = NEW.payment_id AND free_minor >= NEW.amount_minor) THEN
        RAISE EXCEPTION 'matched amounts can''t exceed the payment' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM (SELECT currency, cancelled FROM order_version
            WHERE order_id = NEW.order_id ORDER BY version DESC LIMIT 1) o
        WHERE o.currency = NEW.currency AND NOT o.cancelled
    ) THEN
        RAISE EXCEPTION 'the order is cancelled or in another currency' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER match_fits BEFORE INSERT ON order_match FOR EACH ROW EXECUTE FUNCTION match_fits();

-- What each match is worth today. A payment can shrink later: money is sent back, or a report is taken
-- off it. We can't know which of its orders lost the money, so each is counted as if it did.
CREATE VIEW order_match_now AS
SELECT m.id, m.order_id, m.payment_id, m.currency, m.amount_minor, m.matched_by, m.matched_at,
       n.trust,
       greatest(m.amount_minor - greatest(t.matched
         - greatest(coalesce(n.amount_minor - n.reversed_minor, 0), 0), 0), 0)::bigint AS counts_minor
FROM order_match m
CROSS JOIN LATERAL (SELECT sum(amount_minor) AS matched FROM order_match
    WHERE payment_id = m.payment_id AND undone_at IS NULL) t
-- LIMIT looks up the one payment. Without it, PostgreSQL may add up every payment there is.
LEFT JOIN LATERAL (SELECT * FROM payment_now WHERE id = m.payment_id LIMIT 1) n ON true
WHERE m.undone_at IS NULL;

GRANT SELECT, INSERT ON order_match TO rp_app;
GRANT UPDATE (undone_by, undone_at) ON order_match TO rp_app;
GRANT SELECT ON payment_free, order_match_now TO rp_app;
