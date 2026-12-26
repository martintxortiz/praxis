"""Alembic runs this for every command, such as `alembic upgrade head`."""

from alembic import context
from sqlmodel import SQLModel

from praxis_api.db.engine import engine

# Imported so that their tables are known to SQLModel.metadata.
from praxis_api.nodes import models  # noqa: F401
from praxis_api.telemetry import events, gaps, journal  # noqa: F401


def include_object(_object, _name, _type, is_in_database: bool, model) -> bool:
    # Some tables and indexes have no model, such as `sample`. Without this, a generated migration would drop them.
    return model is not None or not is_in_database


with engine.connect() as connection:
    context.configure(connection=connection, target_metadata=SQLModel.metadata, include_object=include_object)
    with context.begin_transaction():
        context.run_migrations()
