CREATE TABLE device_session (
    device VARCHAR NOT NULL,
    session VARCHAR NOT NULL,
    seq BIGINT NOT NULL,
    time TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (device, session)
);

CREATE TABLE telemetry_gap (
    device VARCHAR NOT NULL,
    session VARCHAR NOT NULL,
    first_seq BIGINT NOT NULL,
    frames BIGINT NOT NULL,
    after TIMESTAMPTZ,
    before TIMESTAMPTZ NOT NULL,
    found_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (device, session, first_seq)
);
CREATE INDEX ix_telemetry_gap_found_at ON telemetry_gap (found_at);
