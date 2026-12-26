import os
from collections.abc import Generator

from dotenv import load_dotenv
from sqlalchemy.engine import URL
from sqlmodel import Session, SQLModel, create_engine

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


engine = create_engine(_database_url(), pool_pre_ping=True)


def create_db_and_tables() -> None:
    # Import models here so they register on SQLModel.metadata before create_all()
    from praxis_api.nodes.models import CREATE_DEVICE_INDEX
    from praxis_api.telemetry.models import CREATE_SAMPLE_TABLE

    SQLModel.metadata.create_all(engine)
    with engine.begin() as connection:
        connection.exec_driver_sql("CREATE EXTENSION IF NOT EXISTS timescaledb")
        connection.exec_driver_sql(CREATE_SAMPLE_TABLE)
        connection.exec_driver_sql(CREATE_DEVICE_INDEX)


def get_session() -> Generator[Session, None, None]:
    with Session(engine) as session:
        yield session
