-- What a customer wrote, kept as it came. It waits until a person makes an order of it, or says it is not one.

CREATE TABLE order_message (
    id       uuid PRIMARY KEY,
    body     text NOT NULL CHECK (length(body) <= 10000 AND body ~ '\S'),
    saved_by text NOT NULL CHECK (length(btrim(saved_by)) > 0),
    saved_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON COLUMN order_message.id IS 'Made with the empty form, so sending it twice keeps one message.';
CREATE INDEX order_message_words ON order_message (md5(body));

CREATE TABLE order_source (
    order_id   uuid PRIMARY KEY REFERENCES customer_order,
    message_id uuid NOT NULL UNIQUE REFERENCES order_message
);
COMMENT ON TABLE order_source IS 'Which message an order was made from. A message makes one order, so nobody packs it twice.';

GRANT SELECT, INSERT ON order_message, order_source TO rp_app;
