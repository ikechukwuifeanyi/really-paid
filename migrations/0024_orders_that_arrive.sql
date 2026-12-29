-- Orders that a shop sends by itself. What it said each time is kept, and one order comes out of it.

CREATE TABLE order_arrival (
    id            uuid PRIMARY KEY DEFAULT uuidv7(),
    connection_id uuid NOT NULL,
    notice_id     uuid NOT NULL,
    record_id     text NOT NULL CHECK (length(record_id) BETWEEN 1 AND 200),
    changed_at    timestamptz NOT NULL,
    state         text NOT NULL CHECK (state IN ('open', 'closed', 'unfinished')),
    content       jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
    outcome       text NOT NULL CHECK (outcome IN ('old', 'same', 'skip', 'add', 'words', 'change', 'cancel', 'reopen', 'apart')),
    message_id    uuid REFERENCES order_message,
    read_at       timestamptz NOT NULL DEFAULT now(),
    CHECK ((outcome = 'words') = (message_id IS NOT NULL)),
    FOREIGN KEY (notice_id, connection_id) REFERENCES notice (id, connection_id)
);
COMMENT ON TABLE order_arrival IS 'What a shop said about one of its orders, each time that was newer than before, and what came of it.';
COMMENT ON COLUMN order_arrival.changed_at IS 'The shop''s own time. Messages can come out of order, so this decides which is newest.';
CREATE INDEX order_arrival_newest ON order_arrival (connection_id, record_id, changed_at DESC, id DESC);
CREATE INDEX order_arrival_apart ON order_arrival (connection_id, record_id) WHERE outcome = 'apart';
CREATE INDEX order_arrival_message ON order_arrival (message_id) WHERE message_id IS NOT NULL;

-- A shop can name the payment for an order. Looked up both ways.
CREATE INDEX order_arrival_names ON order_arrival ((content->>'reference')) WHERE content ? 'reference';
CREATE INDEX evidence_record ON evidence (record_id) WHERE kind = 'payment';

CREATE TABLE order_from (
    order_id      uuid PRIMARY KEY REFERENCES customer_order,
    connection_id uuid NOT NULL REFERENCES connection,
    record_id     text NOT NULL CHECK (length(record_id) BETWEEN 1 AND 200),
    shop_number   text NOT NULL CHECK (length(btrim(shop_number)) BETWEEN 1 AND 100),
    UNIQUE (connection_id, record_id)
);
COMMENT ON TABLE order_from IS 'Which order of which shop this is. One order there is one order here, however often it is sent.';

GRANT SELECT, INSERT ON order_arrival, order_from TO rp_app;
