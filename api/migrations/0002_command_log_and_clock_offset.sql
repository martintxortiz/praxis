CREATE TABLE command_log (
    id UUID NOT NULL,
    device VARCHAR NOT NULL,
    key VARCHAR NOT NULL,
    value JSONB NOT NULL,
    priority VARCHAR(32) NOT NULL,
    sender VARCHAR,
    sent_at TIMESTAMPTZ NOT NULL,
    answered_at TIMESTAMPTZ,
    outcome VARCHAR(32) NOT NULL,
    error VARCHAR,
    PRIMARY KEY (id, device)
);
CREATE INDEX ix_command_log_sent_at ON command_log (sent_at);

CREATE TABLE clock_offset (
    device VARCHAR NOT NULL,
    measured_at TIMESTAMPTZ NOT NULL,
    offset_ms DOUBLE PRECISION NOT NULL,
    PRIMARY KEY (device, measured_at)
);
