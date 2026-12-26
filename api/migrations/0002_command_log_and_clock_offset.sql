-- What each device was told to do, and how that ended. A command for several devices has one record for each.
CREATE TABLE command_log (
    id UUID NOT NULL, -- the same for every device that should get the command
    device VARCHAR NOT NULL,
    key VARCHAR NOT NULL,
    value JSONB NOT NULL,
    priority VARCHAR(32) NOT NULL,
    sender VARCHAR, -- empty until users can log in
    sent_at TIMESTAMPTZ NOT NULL, -- by the clock of the API, like answered_at
    answered_at TIMESTAMPTZ,
    outcome VARCHAR(32) NOT NULL,
    error VARCHAR,
    PRIMARY KEY (id, device)
);
CREATE INDEX ix_command_log_sent_at ON command_log (sent_at);

-- How far the clock of a device is ahead of the clock of the API. Subtract it from the time of a sample to compare the two.
CREATE TABLE clock_offset (
    device VARCHAR NOT NULL,
    measured_at TIMESTAMPTZ NOT NULL, -- by the clock of the API
    offset_ms DOUBLE PRECISION NOT NULL,
    PRIMARY KEY (device, measured_at)
);
