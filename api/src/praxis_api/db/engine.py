import os
from collections.abc import Generator

from dotenv import load_dotenv
from sqlmodel import Session, SQLModel, create_engine

load_dotenv()

engine = create_engine(os.environ["DATABASE_URL"])


def create_db_and_tables() -> None:
    # Import models here so they register on SQLModel.metadata before create_all()
    from praxis_api.nodes import models  # noqa: F401
    from praxis_api.telemetry.models import CREATE_SAMPLE_TABLE

    SQLModel.metadata.create_all(engine)
    with engine.begin() as connection:
        connection.exec_driver_sql(CREATE_SAMPLE_TABLE)


def get_session() -> Generator[Session, None, None]:
    with Session(engine) as session:
        yield session
