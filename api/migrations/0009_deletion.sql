CREATE TABLE deletion (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    everything BOOLEAN NOT NULL,
    devices TEXT[] NOT NULL,
    channels TEXT[] NOT NULL,
    requested_by VARCHAR NOT NULL,
    database_time TIMESTAMPTZ NOT NULL DEFAULT now(),
    api_time TIMESTAMPTZ NOT NULL
);
