-- A report can be forged, or be money that no customer paid. The owner sets it aside, and can bring
-- it back.

CREATE TABLE evidence_aside (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    evidence_id uuid NOT NULL REFERENCES evidence,
    aside       boolean NOT NULL,
    said_by     text NOT NULL CHECK (length(btrim(said_by)) > 0),
    said_at     timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE evidence_aside IS 'The newest line for a report says whether it is set aside.';
CREATE INDEX evidence_aside_newest ON evidence_aside (evidence_id, id DESC);

-- On no payment, not replaced by a surer report of the same record, and not set aside.
CREATE VIEW evidence_waiting AS
SELECT e.id, e.occurred_at FROM evidence e
WHERE e.kind = 'payment'
  AND NOT EXISTS (SELECT 1 FROM payment_evidence pe
    WHERE pe.evidence_id = e.id AND pe.undone_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM evidence s
    WHERE s.connection_id = e.connection_id AND s.record_id = e.record_id AND s.kind = 'payment'
      AND s.trust > e.trust)
  AND NOT coalesce((SELECT a.aside FROM evidence_aside a
    WHERE a.evidence_id = e.id ORDER BY a.id DESC LIMIT 1), false);

GRANT SELECT, INSERT ON evidence_aside TO rp_app;
GRANT SELECT ON evidence_waiting TO rp_app;
