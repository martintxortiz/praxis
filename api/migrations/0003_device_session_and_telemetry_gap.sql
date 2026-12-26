-- The last frame that was stored of each run of a device, to compare with it after a restart of the API.
CREATE TABLE device_session (
    device VARCHAR NOT NULL,
    session VARCHAR NOT NULL,
    seq BIGINT NOT NULL,
    time TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (device, session)
);

-- Frames that a device sent or measured, and that are not in the database.
CREATE TABLE telemetry_gap (
    device VARCHAR NOT NULL,
    session VARCHAR NOT NULL,
    first_seq BIGINT NOT NULL, -- the first frame that is missing
    frames BIGINT NOT NULL, -- how many are missing
    after TIMESTAMPTZ, -- the last frame before the gap. Empty when the first frames of the run are missing.
    before TIMESTAMPTZ NOT NULL, -- the first frame after the gap
    found_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (device, session, first_seq)
);
CREATE INDEX ix_telemetry_gap_found_at ON telemetry_gap (found_at);
