-- A shop or a payment company can send a removed customer's order or payment again, also one that never
-- became an order here. So it is remembered by its own number there, and the name doesn't come back.

CREATE TABLE record_nameless (
    connection_id uuid NOT NULL REFERENCES connection,
    record_id     text NOT NULL,
    PRIMARY KEY (connection_id, record_id)
);
COMMENT ON TABLE record_nameless IS 'Orders and payments, by their number at the sender, whose customer was removed.';
GRANT SELECT ON record_nameless TO rp_app;
INSERT INTO record_nameless
    SELECT connection_id, record_id FROM order_from JOIN order_nameless USING (order_id)
    UNION SELECT a.connection_id, a.record_id FROM order_arrival a
        WHERE a.content -> 'typed' ->> 'customer' = 'Removed customer'
    UNION SELECT e.connection_id, e.record_id FROM evidence e JOIN notice n ON n.id = e.notice_id
        WHERE n.erased_at IS NOT NULL AND e.payer IS NULL AND e.words IS NULL;

-- As in 0033, with two changes: the numbers are remembered, and a list that was sent and never used goes
-- at once, not after a day. Not when a sender repeats itself: someone may be looking at a list just then.
CREATE OR REPLACE FUNCTION remove_customer(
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
            OR (who NOT LIKE 'connection:%'
                AND NOT EXISTS (SELECT 1 FROM public.list_import i WHERE i.file_id = f.id)));
    INSERT INTO public.record_nameless (connection_id, record_id)
        SELECT connection_id, record_id FROM public.order_arrival WHERE id = ANY (arrivals)
        UNION SELECT connection_id, record_id FROM public.evidence WHERE id = ANY (reports)
        UNION SELECT connection_id, record_id FROM public.order_from WHERE order_id = ANY (orders)
        ON CONFLICT DO NOTHING;
    INSERT INTO public.order_nameless (order_id, removed_by) SELECT DISTINCT unnest(orders), who
        ON CONFLICT DO NOTHING;
    INSERT INTO public.event (actor, action, subject_id)
        SELECT DISTINCT who, 'order.customer_removed', one FROM unnest(orders) AS one;
END $$;
