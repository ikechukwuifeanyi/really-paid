-- Tools we have never heard of. The owner says what the fields of a message mean.

CREATE TABLE format (
    id            uuid PRIMARY KEY DEFAULT uuidv7(),
    connection_id uuid NOT NULL REFERENCES connection,
    body          jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object' AND length(body::text) <= 5000),
    made_by       text NOT NULL CHECK (length(btrim(made_by)) > 0),
    created_at    timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, connection_id)
);
COMMENT ON TABLE format IS 'What the fields mean, as the owner chose. The newest counts; older ones stay as history.';
CREATE INDEX format_newest ON format (connection_id, id DESC);

ALTER TABLE connection ADD COLUMN needs_format boolean NOT NULL DEFAULT false;
ALTER TABLE connection ADD COLUMN trusted boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN connection.trusted IS 'The owner vouches for this tool, so its unsigned messages count as reported.';

-- A message that gave nothing is read again when the owner corrects the format.
ALTER TABLE notice_read DROP CONSTRAINT notice_read_pkey;
ALTER TABLE notice_read ADD COLUMN id uuid PRIMARY KEY DEFAULT uuidv7();
ALTER TABLE notice_read ADD COLUMN format_id uuid REFERENCES format;
ALTER TABLE notice_read ADD COLUMN only_a_test boolean NOT NULL DEFAULT false;
ALTER TABLE notice_read ADD UNIQUE NULLS NOT DISTINCT (notice_id, format_id);
COMMENT ON COLUMN notice_read.only_a_test IS 'The owner said it was sent to try the connection. It is never counted.';

CREATE VIEW notice_unread AS
SELECT n.id, n.connection_id, n.trust, n.body, c.connector, f.id AS format_id, f.body AS format
FROM notice n
JOIN connection c ON c.id = n.connection_id
LEFT JOIN LATERAL (
    SELECT id, body FROM format WHERE connection_id = n.connection_id ORDER BY id DESC LIMIT 1
) f ON true
WHERE (f.id IS NOT NULL OR NOT c.needs_format)
  AND NOT EXISTS (
    SELECT 1 FROM notice_read r WHERE r.notice_id = n.id
      AND (r.reports > 0 OR r.only_a_test OR r.format_id IS NOT DISTINCT FROM f.id));
COMMENT ON VIEW notice_unread IS 'Saved, and still to be read with the newest format.';

GRANT SELECT ON format, notice_unread TO rp_app;
GRANT INSERT ON format TO rp_app;
GRANT UPDATE (trusted) ON connection TO rp_app;
