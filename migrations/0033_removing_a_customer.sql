-- A customer can ask to be removed. Who they are goes everywhere at once. What was paid stays.

ALTER TABLE notice ADD erased_at timestamptz;
COMMENT ON COLUMN notice.erased_at IS 'Its words were removed with a customer. What was read from it stays.';
ALTER TABLE order_message ADD erased_at timestamptz;

-- The fingerprint stays that of what came, so that the same message is still known when it is sent again.
ALTER TABLE notice ALTER fingerprint DROP EXPRESSION;
CREATE FUNCTION notice_fingerprint() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.fingerprint := sha256(NEW.body);
    RETURN NEW;
END $$;
CREATE TRIGGER notice_fingerprint BEFORE INSERT ON notice FOR EACH ROW EXECUTE FUNCTION notice_fingerprint();

CREATE TABLE order_nameless (
    order_id   uuid PRIMARY KEY REFERENCES customer_order,
    removed_by text NOT NULL CHECK (length(btrim(removed_by)) > 0),
    removed_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE order_nameless IS 'Orders whose customer was removed. A shop that sends one again doesn''t bring the name back.';
GRANT SELECT ON order_nameless TO rp_app;

-- An empty original holds nothing to read.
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
  AND n.erased_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM notice_read r WHERE r.notice_id = n.id
      AND (r.reports > 0 OR r.only_a_test OR r.format_id IS NOT DISTINCT FROM f.id));

-- A reading that is finished can still lose its answer, and nothing else.
CREATE OR REPLACE FUNCTION ai_reading_finished_once() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.finished_at IS NULL OR (OLD.finished_at IS NOT NULL AND NOT
        (NEW.problem IS NOT DISTINCT FROM 'erased' AND NEW.finished_at = OLD.finished_at AND NEW.cost_nano = OLD.cost_nano)) THEN
        RAISE EXCEPTION 'a reading is finished once';
    END IF;
    RETURN NEW;
END $$;

-- The app may not change the history. This is the one way around that, and it can only take words away:
-- no amount, date, product or number is touched, and it says who asked for it.
CREATE FUNCTION remove_customer(
    orders uuid[], messages uuid[], arrivals uuid[], reports uuid[], originals uuid[],
    list_imports uuid[], list_places int[], who text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    gone CONSTANT text := 'Removed at the customer''s request.';
    nobody CONSTANT text := 'Removed customer';
BEGIN
    UPDATE public.order_version SET customer = nobody, note = NULL WHERE order_id = ANY (orders);
    UPDATE public.order_arrival SET content = content
        || jsonb_build_object('typed', (content -> 'typed') || jsonb_build_object('customer', nobody, 'note', ''))
        || CASE WHEN content ? 'words' THEN jsonb_build_object('words', gone) ELSE '{}' END
        WHERE id = ANY (arrivals);
    UPDATE public.order_message SET body = gone, sender = NULL, file = NULL, file_kind = NULL,
        pages = NULL, bare_pages = NULL, erased_at = coalesce(erased_at, now()) WHERE id = ANY (messages);
    UPDATE public.ai_reading SET answer = NULL, problem = 'erased', finished_at = coalesce(finished_at, now()),
        cost_nano = coalesce(cost_nano, held_nano) WHERE message_id = ANY (messages);
    UPDATE public.evidence SET payer = NULL, words = NULL WHERE id = ANY (reports);
    -- A file that was never counted may be sent again, so it is forgotten whole.
    UPDATE public.notice n SET body = convert_to(gone, 'UTF8'), erased_at = coalesce(erased_at, now()),
        fingerprint = CASE WHEN EXISTS (SELECT 1 FROM public.notice_read r WHERE r.notice_id = n.id)
            THEN n.fingerprint ELSE sha256(n.id::text::bytea) END
        WHERE id = ANY (originals);
    UPDATE public.list_line l SET name = nobody, phone = NULL
        FROM unnest(list_imports, list_places) AS t (import, place)
        WHERE l.import_id = t.import AND l.place = t.place AND l.kind <> 'products';
    UPDATE public.import_file f SET body = convert_to(gone || ' ' || f.id, 'UTF8')
        WHERE kind <> 'products' AND (id IN (SELECT file_id FROM public.list_import WHERE id = ANY (list_imports))
            -- Sent, looked at and never used. Nothing refers to them.
            OR (saved_at < now() - interval '1 day'
                AND NOT EXISTS (SELECT 1 FROM public.list_import i WHERE i.file_id = f.id)));
    INSERT INTO public.order_nameless (order_id, removed_by) SELECT DISTINCT unnest(orders), who
        ON CONFLICT DO NOTHING;
    INSERT INTO public.event (actor, action, subject_id)
        SELECT DISTINCT who, 'order.customer_removed', one FROM unnest(orders) AS one;
END $$;
REVOKE ALL ON FUNCTION remove_customer FROM PUBLIC;
GRANT EXECUTE ON FUNCTION remove_customer TO rp_app;
