import os
from collections.abc import Generator

from dotenv import load_dotenv
from sqlmodel import Session, SQLModel, create_engine

load_dotenv()

engine = create_engine(os.environ["DATABASE_URL"])


def create_db_and_tables() -> None:
    # Import models here so they register on SQLModel.metadata before create_all()
    from praxis_api.nodes import models  # noqa: F401

    SQLModel.metadata.create_all(engine)


def get_session() -> Generator[Session, None, None]:
    with Session(engine) as session:
        yield session
