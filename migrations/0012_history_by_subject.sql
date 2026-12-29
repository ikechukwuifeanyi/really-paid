-- The history of one thing, newest first. Asked each time a list of connections is shown.
CREATE INDEX event_subject ON event (subject_id, action, at DESC);
