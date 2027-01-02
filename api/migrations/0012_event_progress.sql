-- A device may resend its last event frame after a crash. Its telemetry may still be uncommitted.
CREATE TABLE event_progress (
    device TEXT PRIMARY KEY,
    session TEXT NOT NULL,
    seq BIGINT NOT NULL
);
