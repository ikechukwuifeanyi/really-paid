-- Statement files. A file is saved when it arrives, and counts only once the owner approves it.

ALTER TABLE connection ADD COLUMN needs_approval boolean NOT NULL DEFAULT false;

CREATE TABLE notice_approved (
    notice_id   uuid PRIMARY KEY REFERENCES notice,
    approved_by text NOT NULL CHECK (length(btrim(approved_by)) > 0),
    approved_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE notice_approved IS 'The owner saw what a file says, and accepted it.';

CREATE OR REPLACE VIEW notice_unread AS
SELECT n.id, n.connection_id, n.trust, n.body, c.connector, f.id AS format_id, f.body AS format
FROM notice n
JOIN connection c ON c.id = n.connection_id
LEFT JOIN LATERAL (
    SELECT id, body FROM format WHERE connection_id = n.connection_id ORDER BY id DESC LIMIT 1
) f ON true
WHERE (f.id IS NOT NULL OR NOT c.needs_format)
  AND (NOT c.needs_approval OR EXISTS (SELECT 1 FROM notice_approved a WHERE a.notice_id = n.id))
  AND NOT EXISTS (
    SELECT 1 FROM notice_read r WHERE r.notice_id = n.id
      AND (r.reports > 0 OR r.only_a_test OR r.format_id IS NOT DISTINCT FROM f.id));

-- Every join of a report, undone ones too. Without this, reading a large file slows with the square
-- of the number of payments.
CREATE INDEX payment_evidence_history ON payment_evidence (evidence_id);

GRANT SELECT, INSERT ON notice_approved TO rp_app;
