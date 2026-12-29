-- The co-pilot may use AI to understand a question. The owner allows that apart from reading orders.

ALTER TABLE ai_setting ADD COLUMN questions boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN ai_setting.questions IS 'The owner agreed that questions typed to the co-pilot are sent too.';

CREATE TABLE ai_question (
    id          uuid PRIMARY KEY DEFAULT uuidv7(),
    setting_id  uuid NOT NULL REFERENCES ai_setting,
    prompt      int NOT NULL,
    held_nano   bigint NOT NULL CHECK (held_nano > 0),
    asked_by    text NOT NULL CHECK (length(btrim(asked_by)) > 0),
    asked_at    timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    cost_nano   bigint CHECK (cost_nano >= 0),
    problem     text CHECK (problem ~ '^[a-z_]{1,40}$'),
    CHECK ((finished_at IS NULL) = (cost_nano IS NULL)),
    CHECK (problem IS NULL OR finished_at IS NOT NULL)
);
COMMENT ON TABLE ai_question IS 'Who asked, when and what it cost. The question itself is not kept.';
CREATE INDEX ai_question_asked ON ai_question (asked_at);

CREATE TRIGGER ai_question_finished_once BEFORE UPDATE ON ai_question
    FOR EACH ROW EXECUTE FUNCTION ai_reading_finished_once();

GRANT SELECT, INSERT ON ai_question TO rp_app;
GRANT UPDATE (finished_at, cost_nano, problem) ON ai_question TO rp_app;
