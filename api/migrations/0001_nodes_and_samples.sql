CREATE EXTENSION IF NOT EXISTS timescaledb;

CREATE TABLE IF NOT EXISTS node (
    id UUID PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    created_by VARCHAR,
    updated_by VARCHAR,
    name VARCHAR NOT NULL,
    type VARCHAR(32) NOT NULL,
    content JSONB NOT NULL,
    parent_id UUID REFERENCES node (id) ON DELETE CASCADE,
    archived BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS ix_node_type ON node (type);
CREATE INDEX IF NOT EXISTS ix_node_parent_id ON node (parent_id);
CREATE INDEX IF NOT EXISTS ix_node_archived ON node (archived);
CREATE UNIQUE INDEX IF NOT EXISTS node_device_id ON node ((content->>'key')) WHERE type = 'DEVICE';

CREATE TABLE IF NOT EXISTS sample (
    time TIMESTAMPTZ NOT NULL,
    channel TEXT NOT NULL,
    value DOUBLE PRECISION,
    text TEXT,
    device TEXT NOT NULL,
    received TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (channel, time)
) WITH (
    tsdb.hypertable, tsdb.partition_column = 'time', tsdb.chunk_interval = '1 day', tsdb.create_default_indexes = false,
    tsdb.segmentby = 'channel', tsdb.orderby = 'time DESC'
);
