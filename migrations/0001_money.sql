-- Money that arrives. Every arrival is evidence; evidence about the same money becomes one payment.
-- The application login may add to these tables. It may not rewrite them.

CREATE TABLE connection (
    id          uuid PRIMARY KEY DEFAULT uuidv7(),
    connector   text NOT NULL CHECK (connector ~ '^[a-z][a-z0-9-]{1,40}$'),
    label       text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 80),
    created_at  timestamptz NOT NULL DEFAULT now(),
    disabled_at timestamptz
);
COMMENT ON TABLE connection IS 'One tool the business has linked. Turning it off keeps its history.';

CREATE TABLE notice (
    id            uuid PRIMARY KEY DEFAULT uuidv7(),
    connection_id uuid NOT NULL REFERENCES connection,
    fingerprint   bytea NOT NULL GENERATED ALWAYS AS (sha256(body)) STORED,
    body          bytea NOT NULL CHECK (octet_length(body) BETWEEN 1 AND 10485760),
    received_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (connection_id, fingerprint),
    UNIQUE (id, connection_id)
);
COMMENT ON TABLE notice IS 'The untouched original of a message, alert or file, saved before anything reads it.';

-- In order of strength: a later value beats an earlier one.
CREATE TYPE trust AS ENUM ('claimed', 'reported', 'confirmed');
CREATE TYPE evidence_kind AS ENUM ('payment', 'reversal', 'settlement');

CREATE TABLE evidence (
    id            uuid PRIMARY KEY DEFAULT uuidv7(),
    connection_id uuid NOT NULL,
    notice_id     uuid NOT NULL,
    record_id     text NOT NULL CHECK (length(record_id) BETWEEN 1 AND 200),
    kind          evidence_kind NOT NULL,
    trust         trust NOT NULL,
    amount_minor  bigint NOT NULL CHECK (amount_minor > 0),
    fee_minor     bigint CHECK (fee_minor >= 0 AND fee_minor <= amount_minor),
    currency      text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    occurred_at   timestamptz NOT NULL,
    recorded_at   timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (notice_id, connection_id) REFERENCES notice (id, connection_id),
    -- A provider may send one record many times. A later reversal of it is a separate fact.
    UNIQUE (connection_id, record_id, kind),
    UNIQUE (id, kind, currency)
);
COMMENT ON COLUMN evidence.amount_minor IS 'Whole kobo or cents, before the provider takes its fee.';
COMMENT ON COLUMN evidence.fee_minor IS 'Empty means the source did not say. It does not mean zero.';

CREATE TABLE payment (
    id           uuid PRIMARY KEY DEFAULT uuidv7(),
    amount_minor bigint NOT NULL CHECK (amount_minor > 0),
    currency     text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    created_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, currency)
);

CREATE TABLE payment_evidence (
    id          uuid PRIMARY KEY DEFAULT uuidv7(),
    payment_id  uuid NOT NULL,
    evidence_id uuid NOT NULL,
    -- Always 'payment', so a lump-sum settlement can never be counted as another payment.
    kind        evidence_kind NOT NULL DEFAULT 'payment' CHECK (kind = 'payment'),
    currency    text NOT NULL,
    joined_by   text NOT NULL CHECK (length(btrim(joined_by)) > 0),
    reason      text NOT NULL CHECK (length(btrim(reason)) > 0),
    joined_at   timestamptz NOT NULL DEFAULT now(),
    undone_by   text CHECK (length(btrim(undone_by)) > 0),
    undone_at   timestamptz,
    CHECK ((undone_by IS NULL) = (undone_at IS NULL)),
    FOREIGN KEY (payment_id, currency) REFERENCES payment (id, currency),
    FOREIGN KEY (evidence_id, kind, currency) REFERENCES evidence (id, kind, currency)
);
COMMENT ON TABLE payment_evidence IS 'Which evidence supports which payment. Undoing a join keeps the row.';

-- One piece of evidence supports at most one payment at a time.
CREATE UNIQUE INDEX payment_evidence_live ON payment_evidence (evidence_id) WHERE undone_at IS NULL;
CREATE INDEX payment_evidence_payment ON payment_evidence (payment_id) WHERE undone_at IS NULL;

CREATE FUNCTION keep_undo() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.undone_at IS NOT NULL THEN
        RAISE EXCEPTION 'this join was already undone; add a new one' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER keep_undo BEFORE UPDATE ON payment_evidence FOR EACH ROW EXECUTE FUNCTION keep_undo();

-- A payment is only as good as its best evidence, and one with no evidence left is not shown.
CREATE VIEW payment_now AS
SELECT p.id, p.amount_minor, p.currency, max(e.trust) AS trust,
       min(e.occurred_at) AS occurred_at, count(*)::int AS evidence_count
FROM payment p
JOIN payment_evidence pe ON pe.payment_id = p.id AND pe.undone_at IS NULL
JOIN evidence e ON e.id = pe.evidence_id
GROUP BY p.id;

CREATE TABLE event (
    id         uuid PRIMARY KEY DEFAULT uuidv7(),
    at         timestamptz NOT NULL DEFAULT now(),
    actor      text NOT NULL CHECK (length(btrim(actor)) > 0),
    action     text NOT NULL CHECK (action ~ '^[a-z]+\.[a-z_]+$'),
    subject_id uuid
);
COMMENT ON TABLE event IS 'Who did what, and when. Record numbers only: never a name, phone number or message.';

GRANT SELECT ON ALL TABLES IN SCHEMA public TO rp_app;
GRANT INSERT ON connection, notice, evidence, payment, payment_evidence, event TO rp_app;
GRANT UPDATE (label, disabled_at) ON connection TO rp_app;
GRANT UPDATE (undone_by, undone_at) ON payment_evidence TO rp_app;
