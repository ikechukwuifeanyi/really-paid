-- An open page hears that something changed, and asks again by itself. What changed is never said here.

CREATE FUNCTION say_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_notify('really_paid_changed', '');
    RETURN NULL;
END $$;

DO $$
DECLARE one text;
BEGIN
    FOREACH one IN ARRAY ARRAY[
        'connection', 'address', 'notice', 'notice_read', 'evidence', 'evidence_aside', 'payment_evidence',
        'format', 'connection_key', 'lookup', 'customer_order', 'order_version', 'order_match', 'order_message',
        'order_source', 'order_approval', 'order_file', 'order_arrival', 'chat_line', 'list_import',
        'ai_setting', 'ai_reading', 'backup', 'backup_plan', 'release_check', 'alert_way', 'event'
    ] LOOP
        EXECUTE format('CREATE TRIGGER say_changed AFTER INSERT OR UPDATE ON %I
            FOR EACH STATEMENT EXECUTE FUNCTION say_changed()', one);
    END LOOP;
END $$;

-- A mailbox is opened every minute, and mostly holds nothing new.
CREATE TRIGGER say_changed AFTER INSERT ON mailbox FOR EACH ROW EXECUTE FUNCTION say_changed();
CREATE TRIGGER say_changed_again AFTER UPDATE ON mailbox FOR EACH ROW
    WHEN (OLD.problem IS DISTINCT FROM NEW.problem OR OLD.last_uid <> NEW.last_uid)
    EXECUTE FUNCTION say_changed();
