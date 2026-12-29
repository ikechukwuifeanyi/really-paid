-- A PDF or a photo of an order. It is a message as any other: `body` then holds the words found in it, if any.

ALTER TABLE order_message
    DROP CONSTRAINT order_message_body_check,
    ADD COLUMN file bytea,
    ADD COLUMN file_kind text,
    ADD COLUMN pages smallint,
    ADD COLUMN bare_pages smallint,
    ADD CONSTRAINT order_message_body_check CHECK (length(body) <= 10000 AND (body ~ '\S' OR file IS NOT NULL)),
    ADD CONSTRAINT order_message_file_check CHECK (num_nulls(file, file_kind, pages, bare_pages) IN (0, 4)),
    ADD CONSTRAINT order_message_size_check CHECK (octet_length(file) BETWEEN 1 AND 7340032),
    ADD CONSTRAINT order_message_kind_check
        CHECK (file_kind IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
    ADD CONSTRAINT order_message_pages_check CHECK (pages BETWEEN 1 AND 10 AND bare_pages BETWEEN 0 AND pages);
COMMENT ON COLUMN order_message.file IS 'As it came. A photo may be smaller, and is without what a camera noted about the place and the phone.';
COMMENT ON COLUMN order_message.bare_pages IS 'Pages without a word that could be taken out: scans and photos.';
CREATE INDEX order_message_file ON order_message (sha256(file)) WHERE file IS NOT NULL;
