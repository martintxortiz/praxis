"""The tables from before there were migrations. Existing databases already have them, so everything is IF NOT EXISTS."""

from alembic import op

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None

STATEMENTS = (
    "CREATE EXTENSION IF NOT EXISTS timescaledb",
    """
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
    )
    """,
    "CREATE INDEX IF NOT EXISTS ix_node_type ON node (type)",
    "CREATE INDEX IF NOT EXISTS ix_node_parent_id ON node (parent_id)",
    "CREATE INDEX IF NOT EXISTS ix_node_archived ON node (archived)",
    # The ID of a device is stored as `key` in its content, like the key of a channel.
    "CREATE UNIQUE INDEX IF NOT EXISTS node_device_id ON node ((content->>'key')) WHERE type = 'DEVICE'",
    # A hypertable: one partition per day, compressed once it is a day old.
    # The primary key makes storing a frame twice harmless, so devices can resend after a lost connection.
    """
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
    )
    """,
)


def upgrade() -> None:
    for statement in STATEMENTS:
        op.execute(statement)


def downgrade() -> None:
    raise NotImplementedError("This would delete all telemetry")
