"""The last stored frame of each run of a device, and the frames that are missing."""

import sqlalchemy as sa
from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "device_session",
        sa.Column("device", sa.String(), nullable=False),
        sa.Column("session", sa.String(), nullable=False),
        sa.Column("seq", sa.BigInteger(), nullable=False),
        sa.Column("time", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("device", "session"),
    )
    op.create_table(
        "telemetry_gap",
        sa.Column("device", sa.String(), nullable=False),
        sa.Column("session", sa.String(), nullable=False),
        sa.Column("first_seq", sa.BigInteger(), nullable=False),
        sa.Column("frames", sa.BigInteger(), nullable=False),
        sa.Column("after", sa.DateTime(timezone=True), nullable=True),
        sa.Column("before", sa.DateTime(timezone=True), nullable=False),
        sa.Column("found_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("device", "session", "first_seq"),
    )
    op.create_index("ix_telemetry_gap_found_at", "telemetry_gap", ["found_at"])


def downgrade() -> None:
    op.drop_table("telemetry_gap")
    op.drop_table("device_session")
