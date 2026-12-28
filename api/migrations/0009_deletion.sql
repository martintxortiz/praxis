-- Recorded data that someone asked to delete. The API deletes it in the background, and then removes the row. After a restart it continues.
CREATE TABLE deletion (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    everything BOOLEAN NOT NULL, -- otherwise only what is about these devices and channels
    devices TEXT[] NOT NULL,
    channels TEXT[] NOT NULL,
    requested_by VARCHAR NOT NULL,
    -- What is recorded later stays. Samples have the time of the database, and events the time of the API.
    database_time TIMESTAMPTZ NOT NULL DEFAULT now(),
    api_time TIMESTAMPTZ NOT NULL
);
