-- What happened, from a device that connected to an alert that is still active.
CREATE TABLE event (
    id UUID NOT NULL PRIMARY KEY,
    source VARCHAR NOT NULL,
    level VARCHAR(32) NOT NULL,
    key VARCHAR NOT NULL, -- its channel, or what Praxis noticed. Empty for a single moment.
    text VARCHAR NOT NULL,
    started_at TIMESTAMPTZ NOT NULL,
    ended_at TIMESTAMPTZ -- empty while it is active
);
CREATE INDEX ix_event_started_at ON event (started_at);
