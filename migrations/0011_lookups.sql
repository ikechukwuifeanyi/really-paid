-- Looking records up at a provider, and what each lump sum it paid out was made of.

CREATE TABLE lookup (
    id            uuid PRIMARY KEY DEFAULT uuidv7(),
    connection_id uuid NOT NULL REFERENCES connection,
    asked_at      timestamptz NOT NULL,
    since         timestamptz NOT NULL CHECK (since < asked_at),
    records       int NOT NULL DEFAULT 0 CHECK (records >= 0),
    problem       text CHECK (problem ~ '^[a-zA-Z0-9_]{1,40}$')
);
COMMENT ON TABLE lookup IS 'Each time we asked a provider for its records. A code in "problem" means it did not work.';
CREATE INDEX lookup_newest ON lookup (connection_id, asked_at DESC);

CREATE TABLE settlement_part (
    id              uuid PRIMARY KEY DEFAULT uuidv7(),
    settlement_id   uuid NOT NULL,
    currency        text NOT NULL,
    -- Always 'settlement': only a lump sum is made of other money.
    settlement_kind evidence_kind NOT NULL DEFAULT 'settlement' CHECK (settlement_kind = 'settlement'),
    kind            evidence_kind NOT NULL CHECK (kind IN ('payment', 'reversal')),
    record_id       text NOT NULL CHECK (length(record_id) BETWEEN 1 AND 200),
    part            text CHECK (part IS NULL OR (kind = 'reversal' AND length(part) BETWEEN 1 AND 200)),
    amount_minor    bigint NOT NULL CHECK (amount_minor > 0),
    fee_minor       bigint CHECK (fee_minor >= 0 AND fee_minor <= amount_minor),
    FOREIGN KEY (settlement_id, settlement_kind, currency) REFERENCES evidence (id, kind, currency),
    UNIQUE NULLS NOT DISTINCT (settlement_id, kind, record_id, part)
);
COMMENT ON TABLE settlement_part IS 'What a provider says is inside a lump sum: payments, less its fees and refunds.';

CREATE INDEX evidence_lump ON evidence (currency, amount_minor) WHERE kind = 'settlement';

GRANT SELECT, INSERT ON lookup, settlement_part TO rp_app;
