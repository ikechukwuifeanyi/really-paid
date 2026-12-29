-- Reading a customer's message with AI. Off until the owner adds a key and a limit.

CREATE TABLE ai_setting (
    id          uuid PRIMARY KEY,
    model       text NOT NULL CHECK (model ~ '^[a-z0-9.-]{1,60}$'),
    limit_cents int NOT NULL CHECK (limit_cents BETWEEN 1 AND 1000000),
    sealed      bytea CHECK (octet_length(sealed) BETWEEN 30 AND 2100),
    made_by     text NOT NULL CHECK (length(btrim(made_by)) > 0),
    created_at  timestamptz NOT NULL DEFAULT now(),
    ended_at    timestamptz,
    -- Ending a setting wipes its key. What stays is who chose what, and when.
    CHECK ((sealed IS NULL) = (ended_at IS NOT NULL))
);
COMMENT ON TABLE ai_setting IS 'The one without an end is in use. None: AI is off.';
CREATE UNIQUE INDEX ai_setting_live ON ai_setting ((true)) WHERE ended_at IS NULL;

CREATE FUNCTION ai_setting_only_ended() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.ended_at IS NOT NULL OR NEW.sealed IS NOT NULL THEN
        RAISE EXCEPTION 'a setting can only be ended';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER ai_setting_only_ended BEFORE UPDATE ON ai_setting
    FOR EACH ROW EXECUTE FUNCTION ai_setting_only_ended();

CREATE TABLE ai_reading (
    id          uuid PRIMARY KEY DEFAULT uuidv7(),
    message_id  uuid NOT NULL REFERENCES order_message,
    setting_id  uuid NOT NULL REFERENCES ai_setting,
    prompt      int NOT NULL,
    held_nano   bigint NOT NULL CHECK (held_nano > 0),
    asked_by    text NOT NULL CHECK (length(btrim(asked_by)) > 0),
    asked_at    timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    cost_nano   bigint CHECK (cost_nano >= 0),
    problem     text CHECK (problem ~ '^[a-z_]{1,40}$'),
    answer      jsonb,
    CHECK ((finished_at IS NULL) = (cost_nano IS NULL)),
    CHECK (CASE WHEN finished_at IS NULL THEN num_nonnulls(problem, answer) = 0
                ELSE num_nonnulls(problem, answer) = 1 END)
);
COMMENT ON COLUMN ai_reading.held_nano IS 'The most it could cost, in billionths of a dollar. It counts until the real cost is known.';
COMMENT ON COLUMN ai_reading.answer IS 'What the model said. A suggestion: only a person makes an order of it.';
CREATE INDEX ai_reading_message ON ai_reading (message_id, asked_at);
CREATE INDEX ai_reading_asked ON ai_reading (asked_at);

CREATE FUNCTION ai_reading_finished_once() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.finished_at IS NOT NULL OR NEW.finished_at IS NULL THEN
        RAISE EXCEPTION 'a reading is finished once';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER ai_reading_finished_once BEFORE UPDATE ON ai_reading
    FOR EACH ROW EXECUTE FUNCTION ai_reading_finished_once();

GRANT SELECT, INSERT ON ai_setting, ai_reading TO rp_app;
GRANT UPDATE (sealed, ended_at) ON ai_setting TO rp_app;
GRANT UPDATE (finished_at, cost_nano, problem, answer) ON ai_reading TO rp_app;
