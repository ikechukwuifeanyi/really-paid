-- Approved orders going out in a file. The approval is itself the instruction to send, so the two can't
-- come apart: an approved version waits until it is in a file, and it can be in only one.

CREATE TABLE order_file (
    id       uuid PRIMARY KEY,
    number   int NOT NULL UNIQUE CHECK (number > 0),
    made_by  text NOT NULL CHECK (length(btrim(made_by)) > 0),
    made_at  timestamptz NOT NULL DEFAULT now()
);
COMMENT ON COLUMN order_file.id IS 'Made with the page, so pressing twice makes one file.';

CREATE TABLE order_sent (
    order_id uuid NOT NULL,
    version  int NOT NULL,
    file_id  uuid NOT NULL REFERENCES order_file,
    PRIMARY KEY (order_id, version),
    FOREIGN KEY (order_id, version) REFERENCES order_approval (order_id, version)
);
COMMENT ON TABLE order_sent IS 'Only what was approved can go out, and each version once.';
CREATE INDEX order_sent_file ON order_sent (file_id);

GRANT SELECT, INSERT ON order_file, order_sent TO rp_app;
