-- Looking after the copy itself: its backups, and whether a newer version is out.

CREATE TABLE backup_plan (
    id          uuid PRIMARY KEY DEFAULT uuidv7(),
    every_night boolean NOT NULL,
    keep        int NOT NULL CHECK (keep BETWEEN 2 AND 365),
    made_by     text NOT NULL CHECK (length(btrim(made_by)) > 0),
    made_at     timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE backup_plan IS 'What the owner chose. The newest line counts. Without one: every night, and the newest 14 are kept.';

CREATE TABLE backup (
    id          uuid PRIMARY KEY DEFAULT uuidv7(),
    asked_by    text NOT NULL CHECK (length(btrim(asked_by)) > 0),
    asked_at    timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    file        text CHECK (file ~ '^[a-zA-Z0-9_.-]{1,100}$'),
    bytes       bigint CHECK (bytes > 0),
    problem     text CHECK (problem ~ '^[a-z_]{1,40}$'),
    CHECK ((finished_at IS NULL) = (file IS NULL AND problem IS NULL)),
    CHECK ((file IS NULL) = (bytes IS NULL)),
    CHECK (file IS NULL OR problem IS NULL)
);
COMMENT ON TABLE backup IS 'Each backup that was asked for, by a person or by the night, and what came of it. The app can only ask.';
CREATE INDEX backup_newest ON backup (asked_at DESC);

-- The program beside the database that makes the backups says here that it is alive.
CREATE TABLE backup_keeper (
    single     boolean PRIMARY KEY DEFAULT true CHECK (single),
    seen_at    timestamptz NOT NULL,
    free_bytes bigint CHECK (free_bytes >= 0)
);
COMMENT ON COLUMN backup_keeper.free_bytes IS 'What is left on the disk that holds the backups.';

CREATE TABLE release_check (
    id       uuid PRIMARY KEY DEFAULT uuidv7(),
    asked_at timestamptz NOT NULL DEFAULT now(),
    version  text CHECK (version ~ '^[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}$'),
    problem  text CHECK (problem ~ '^[a-z_]{1,40}$'),
    CHECK ((version IS NULL) <> (problem IS NULL))
);
COMMENT ON TABLE release_check IS 'Each time we asked which version is the newest. Nothing about this copy is sent.';

GRANT SELECT, INSERT ON backup_plan, release_check TO rp_app;
GRANT SELECT ON backup, backup_keeper, migration TO rp_app;
GRANT INSERT (asked_by) ON backup TO rp_app;
