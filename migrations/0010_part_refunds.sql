-- One payment can be sent back in parts. Each part is its own fact, or the second would be lost.

ALTER TABLE evidence ADD COLUMN part text
    CHECK (part IS NULL OR (kind = 'reversal' AND length(part) BETWEEN 1 AND 200));
COMMENT ON COLUMN evidence.part IS 'The source''s own number for one of several refunds of a payment.';
ALTER TABLE evidence DROP CONSTRAINT evidence_connection_id_record_id_kind_trust_key;
ALTER TABLE evidence ADD UNIQUE NULLS NOT DISTINCT (connection_id, record_id, kind, trust, part);

-- Parts are added up. The same refund may be told twice, by a message and then by a lookup, so each
-- level of trust is added up alone and the larger total is used. A provider's own word is enough to
-- take money off; an unsigned claim can only take off another claim.
CREATE OR REPLACE VIEW payment_now AS
SELECT p.id,
       coalesce(max(e.amount_minor) FILTER (WHERE e.trust > 'claimed'), max(e.amount_minor)) AS amount_minor,
       p.currency, max(e.trust) AS trust,
       min(e.occurred_at) AS occurred_at, count(*)::int AS evidence_count,
       coalesce(max(r.amount_minor), 0) AS reversed_minor
FROM payment p
JOIN payment_evidence pe ON pe.payment_id = p.id AND pe.undone_at IS NULL
JOIN evidence e ON e.id = pe.evidence_id
LEFT JOIN LATERAL (
    SELECT max(total) AS amount_minor FROM (
        SELECT sum(amount_minor)::bigint AS total FROM evidence
        WHERE connection_id = e.connection_id AND record_id = e.record_id AND kind = 'reversal'
          AND currency = e.currency AND trust >= least(e.trust, 'reported')
        GROUP BY trust) level
) r ON true
GROUP BY p.id;
