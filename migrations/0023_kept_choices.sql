-- A file is read with the columns it was accepted with. Read with the newest, another file accepted a
-- moment later would change what this one says. Files accepted before this have none, and use the newest.
ALTER TABLE notice_approved ADD COLUMN format_id uuid REFERENCES format;
COMMENT ON COLUMN notice_approved.format_id IS 'What the columns meant when the owner accepted the file.';

CREATE OR REPLACE VIEW notice_unread AS
SELECT n.id, n.connection_id, n.trust, n.body, c.connector, f.id AS format_id, f.body AS format
FROM notice n
JOIN connection c ON c.id = n.connection_id
LEFT JOIN notice_approved a ON a.notice_id = n.id
LEFT JOIN LATERAL (
    SELECT id, body FROM format WHERE connection_id = n.connection_id
      AND (a.format_id IS NULL OR id = a.format_id) ORDER BY id DESC LIMIT 1
) f ON true
WHERE (f.id IS NOT NULL OR NOT c.needs_format)
  AND (NOT c.needs_approval OR a.notice_id IS NOT NULL)
  AND NOT EXISTS (
    SELECT 1 FROM notice_read r WHERE r.notice_id = n.id
      AND (r.reports > 0 OR r.only_a_test OR r.format_id IS NOT DISTINCT FROM f.id));

-- What may take money off depends on how sure the whole payment is, not only the record sent back.
-- Before, an unsigned refund of an unsigned record emptied a payment that a provider had reported.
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
          AND currency = e.currency AND trust >= least('reported', (
            SELECT max(s.trust) FROM payment_evidence o JOIN evidence s ON s.id = o.evidence_id
            WHERE o.payment_id = p.id AND o.undone_at IS NULL))
        GROUP BY trust) level
) r ON true
GROUP BY p.id;
