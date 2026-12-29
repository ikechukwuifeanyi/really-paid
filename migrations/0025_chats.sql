-- What people write to a shop's chat number. Most of it is talk, so it is kept apart from the history
-- that is never erased, and only for a short time. What may be an order moves to order_message.

CREATE TABLE chat_line (
    id            uuid PRIMARY KEY DEFAULT uuidv7(),
    connection_id uuid NOT NULL REFERENCES connection,
    record_hash   bytea NOT NULL CHECK (octet_length(record_hash) = 32),
    customer      text CHECK (length(customer) BETWEEN 1 AND 200),
    sender        text CHECK (length(sender) <= 300),
    words         text CHECK (length(words) BETWEEN 1 AND 5000),
    sure          boolean NOT NULL DEFAULT false,
    sent_at       timestamptz NOT NULL,
    received_at   timestamptz NOT NULL DEFAULT now(),
    judged_at     timestamptz,
    UNIQUE (connection_id, record_hash),
    CHECK ((words IS NULL) = (customer IS NULL) AND (words IS NOT NULL OR sender IS NULL))
);
COMMENT ON TABLE chat_line IS 'One chat message, for a short time. Its words are erased first. The empty line stays some days, because a provider can send the same message again.';
COMMENT ON COLUMN chat_line.record_hash IS 'A fingerprint, because a provider''s own number can hold the customer''s phone number.';
COMMENT ON COLUMN chat_line.sure IS 'A cart, or anything else that is an order whatever its words are.';
COMMENT ON COLUMN chat_line.judged_at IS 'When it was taken for talk. A person can still say that it is an order until it is erased.';
CREATE INDEX chat_line_waiting ON chat_line (connection_id, sent_at) WHERE words IS NOT NULL;
CREATE INDEX chat_line_age ON chat_line (received_at);

-- Beside the words, not in them: it is not something the customer wrote, and it is never sent to an AI.
ALTER TABLE order_message ADD COLUMN sender text CHECK (length(sender) <= 300);
COMMENT ON COLUMN order_message.sender IS 'Who wrote it, when a chat says so.';

GRANT SELECT, INSERT, DELETE ON chat_line TO rp_app;
GRANT UPDATE (customer, sender, words, judged_at) ON chat_line TO rp_app;
