"""Events belong to a system, such as "Propulsion", and not to what noticed them."""

from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column("event", "source", new_column_name="system")
    op.execute("UPDATE event SET system = 'Praxis' WHERE system = 'praxis'")


def downgrade() -> None:
    op.execute("UPDATE event SET system = 'praxis' WHERE system = 'Praxis'")
    op.alter_column("event", "system", new_column_name="source")
