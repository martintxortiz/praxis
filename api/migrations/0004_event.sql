CREATE TABLE event (
    id UUID NOT NULL PRIMARY KEY,
    source VARCHAR NOT NULL,
    level VARCHAR(32) NOT NULL,
    key VARCHAR NOT NULL,
    text VARCHAR NOT NULL,
    started_at TIMESTAMPTZ NOT NULL,
    ended_at TIMESTAMPTZ
);
CREATE INDEX ix_event_started_at ON event (started_at);
