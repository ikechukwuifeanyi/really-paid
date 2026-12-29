-- Telling people that something waits for them, where they will see it.

CREATE TABLE alert_way (
    id         uuid PRIMARY KEY,
    kind       text NOT NULL CHECK (kind IN ('phone', 'slack', 'email')),
    label      text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 100),
    -- Only what is wrong, or new orders and questions too.
    everything boolean NOT NULL,
    -- Whoever holds the address can write there, so it is sealed like a key.
    sealed     bytea CHECK (octet_length(sealed) BETWEEN 30 AND 4100),
    -- A fingerprint of the address, so that one phone has one way.
    mark       text NOT NULL CHECK (mark ~ '^[0-9a-f]{64}$'),
    person_id  uuid REFERENCES person,
    made_by    text NOT NULL CHECK (length(btrim(made_by)) > 0),
    made_at    timestamptz NOT NULL DEFAULT now(),
    ended_at   timestamptz,
    -- Why it ended by itself. Without one, a person ended it.
    ended_why  text CHECK (ended_why ~ '^[a-z_]{1,40}$'),
    CHECK ((sealed IS NULL) = (ended_at IS NOT NULL)),
    CHECK (ended_why IS NULL OR ended_at IS NOT NULL),
    CHECK ((kind = 'phone') = (person_id IS NOT NULL))
);
CREATE UNIQUE INDEX alert_way_live ON alert_way (mark) WHERE ended_at IS NULL;
COMMENT ON TABLE alert_way IS 'Where alerts go. The ones without an end are in use. Ending one wipes its address.';

-- What people were told of and still waits. It is forgotten when it is dealt with, so that it can be told again.
CREATE TABLE alert_told (
    what text PRIMARY KEY CHECK (length(what) BETWEEN 1 AND 200),
    at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE alert (
    id       uuid PRIMARY KEY DEFAULT uuidv7(),
    way_id   uuid NOT NULL REFERENCES alert_way,
    words    text NOT NULL CHECK (length(words) BETWEEN 1 AND 1000),
    made_at  timestamptz NOT NULL DEFAULT now(),
    tried_at timestamptz,
    tries    int NOT NULL DEFAULT 0,
    done_at  timestamptz,
    problem  text CHECK (problem ~ '^[a-z_]{1,40}$')
);
COMMENT ON TABLE alert IS 'Each alert, until it went out or was given up. It never names a customer or an amount.';
CREATE INDEX alert_open ON alert (made_at) WHERE done_at IS NULL;
CREATE INDEX alert_newest ON alert (way_id, made_at DESC);

GRANT SELECT, INSERT ON alert_way, alert_told, alert TO rp_app;
GRANT DELETE ON alert_told TO rp_app;
GRANT UPDATE (sealed, ended_at, ended_why) ON alert_way TO rp_app;
GRANT UPDATE (tried_at, tries, done_at, problem) ON alert TO rp_app;
