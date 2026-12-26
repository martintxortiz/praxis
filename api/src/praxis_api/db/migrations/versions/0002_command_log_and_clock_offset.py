"""Records of every command, and of how far the clocks of devices are off."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "command_log",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("device", sa.String(), nullable=False),
        sa.Column("key", sa.String(), nullable=False),
        sa.Column("value", postgresql.JSONB(), nullable=False),
        sa.Column("priority", sa.String(32), nullable=False),
        sa.Column("sender", sa.String(), nullable=True),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("answered_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("outcome", sa.String(32), nullable=False),
        sa.Column("error", sa.String(), nullable=True),
        sa.PrimaryKeyConstraint("id", "device"),
    )
    op.create_index("ix_command_log_sent_at", "command_log", ["sent_at"])
    op.create_table(
        "clock_offset",
        sa.Column("device", sa.String(), nullable=False),
        sa.Column("measured_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("offset_ms", sa.Float(), nullable=False),
        sa.PrimaryKeyConstraint("device", "measured_at"),
    )


def downgrade() -> None:
    op.drop_table("clock_offset")
    op.drop_table("command_log")
