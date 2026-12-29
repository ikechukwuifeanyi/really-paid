-- Receiving messages, and joining what they say.

CREATE TABLE address (
    id            uuid PRIMARY KEY DEFAULT uuidv7(),
    connection_id uuid NOT NULL REFERENCES connection,
    code_hash     bytea NOT NULL UNIQUE CHECK (octet_length(code_hash) = 32),
    made_by       text NOT NULL CHECK (length(btrim(made_by)) > 0),
    created_at    timestamptz NOT NULL DEFAULT now(),
    replaced_at   timestamptz
);
COMMENT ON TABLE address IS 'The private web address of a connection. Only its fingerprint is kept.';
CREATE UNIQUE INDEX address_live ON address (connection_id) WHERE replaced_at IS NULL;

-- How sure we are is decided when a message arrives, while its signature can still be checked.
ALTER TABLE notice ADD COLUMN trust trust NOT NULL DEFAULT 'claimed';
-- A forged copy that came first must not make us drop the real one, so sureness is part of "the same".
ALTER TABLE notice DROP CONSTRAINT notice_connection_id_fingerprint_key;
ALTER TABLE notice ADD UNIQUE (connection_id, fingerprint, trust);
CREATE INDEX notice_arrived ON notice (connection_id, received_at);

CREATE TABLE notice_read (
    notice_id uuid PRIMARY KEY REFERENCES notice,
    read_at   timestamptz NOT NULL DEFAULT now(),
    reports   int NOT NULL CHECK (reports >= 0),
    problems  jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(problems) = 'array')
);
COMMENT ON TABLE notice_read IS 'Written together with what was read. A notice without a row is still to be read.';

ALTER TABLE evidence ADD COLUMN occurred_until timestamptz
    CHECK (occurred_until > occurred_at AND occurred_until < occurred_at + interval '1 day');
COMMENT ON COLUMN evidence.occurred_until IS 'Empty means the time is exact. A date alone covers its whole day.';
ALTER TABLE evidence ADD COLUMN account text CHECK (length(account) BETWEEN 1 AND 60);
ALTER TABLE evidence ADD COLUMN payer text CHECK (length(payer) BETWEEN 1 AND 200);
ALTER TABLE evidence DROP CONSTRAINT evidence_connection_id_record_id_kind_key;
ALTER TABLE evidence ADD UNIQUE (connection_id, record_id, kind, trust);
CREATE INDEX evidence_when ON evidence (currency, occurred_at) WHERE kind = 'payment';

CREATE TABLE evidence_reference (
    evidence_id uuid NOT NULL REFERENCES evidence,
    scheme      text NOT NULL CHECK (scheme ~ '^[a-z][a-z0-9-]{1,40}$'),
    value       text NOT NULL CHECK (value ~ '^[A-Z0-9]{6,200}$'),
    PRIMARY KEY (evidence_id, scheme, value)
);
CREATE INDEX evidence_reference_value ON evidence_reference (scheme, value);

-- The amount follows the evidence: the full figure once a source reports it, and never a claim's
-- figure once a provider has spoken. A reversal counts when it is as sure as the record it reverses.
DROP VIEW payment_now;
CREATE VIEW payment_now AS
SELECT p.id,
       coalesce(max(e.amount_minor) FILTER (WHERE e.trust > 'claimed'), max(e.amount_minor)) AS amount_minor,
       p.currency, max(e.trust) AS trust,
       min(e.occurred_at) AS occurred_at, count(*)::int AS evidence_count,
       coalesce(max(r.amount_minor), 0) AS reversed_minor
FROM payment p
JOIN payment_evidence pe ON pe.payment_id = p.id AND pe.undone_at IS NULL
JOIN evidence e ON e.id = pe.evidence_id
LEFT JOIN LATERAL (
    SELECT max(amount_minor) AS amount_minor FROM evidence
    WHERE connection_id = e.connection_id AND record_id = e.record_id AND kind = 'reversal'
      AND currency = e.currency AND trust >= e.trust
) r ON true
GROUP BY p.id;

GRANT SELECT ON address, notice_read, evidence_reference, payment_now TO rp_app;
GRANT INSERT ON address, notice_read, evidence_reference TO rp_app;
GRANT UPDATE (replaced_at) ON address TO rp_app;
