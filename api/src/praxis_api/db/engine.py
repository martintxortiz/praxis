import os
from collections.abc import Generator

from alembic import command
from alembic.config import Config
from dotenv import load_dotenv
from sqlalchemy.engine import URL
from sqlmodel import Session, create_engine

load_dotenv()


def _database_url() -> str | URL:
    if url := os.getenv("DATABASE_URL"):
        if url.startswith("postgres://"):
            return url.replace("postgres://", "postgresql+psycopg://", 1)
        if url.startswith("postgresql://"):
            return url.replace("postgresql://", "postgresql+psycopg://", 1)
        return url
    return URL.create(
        "postgresql+psycopg",
        username=os.environ["POSTGRES_USER"],
        password=os.environ["POSTGRES_PASSWORD"],
        host=os.getenv("POSTGRES_HOST", "db"),
        port=int(os.getenv("POSTGRES_PORT", "5432")),
        database=os.environ["POSTGRES_DB"],
    )


# For everything in the background: storing telemetry, the journal and migrations.
engine = create_engine(_database_url(), pool_pre_ping=True)
# For HTTP requests. Separate, so that slow requests cannot hold up telemetry. The web client gives up after 10 seconds too.
request_engine = create_engine(_database_url(), pool_pre_ping=True, connect_args={"options": "-c statement_timeout=10s"})


def migrate_database() -> None:
    """Runs the migrations that this database does not have yet. All of them succeed, or none."""
    config = Config()
    config.set_main_option("script_location", "praxis_api:db/migrations")
    command.upgrade(config, "head")


def get_session() -> Generator[Session, None, None]:
    with Session(request_engine) as session:
        yield session
