"""Runs the real API against a temporary database on the server of DATABASE_URL, which needs TimescaleDB."""

import os
import socket
import subprocess
import time
import unittest
from pathlib import Path
from uuid import uuid4

import httpx
import psycopg
from psycopg.conninfo import make_conninfo

FOLDER = Path(__file__).parents[1]
PROGRAM = FOLDER / "target/debug" / ("praxis-api.exe" if os.name == "nt" else "praxis-api")


def setUpModule() -> None:
    subprocess.run(["cargo", "build", "--quiet"], cwd=FOLDER, check=True)


class ApiTestCase(unittest.TestCase):
    """All tests of a class share one API."""

    database_url: str
    address: str
    http: httpx.Client

    @classmethod
    def setUpClass(cls) -> None:
        name = f"praxis_test_{uuid4().hex[:8]}"
        server = os.environ["DATABASE_URL"].replace("postgresql+psycopg://", "postgresql://")
        cls.admin_url = make_conninfo(server, dbname="postgres")
        with psycopg.connect(cls.admin_url, autocommit=True) as admin:
            admin.execute(f"CREATE DATABASE {name}")
        cls.addClassCleanup(cls.drop_database, name)
        cls.database_url = server.rpartition("/")[0] + f"/{name}"
        cls.prepare_database()

        with socket.socket() as free:
            free.bind(("127.0.0.1", 0))
            cls.address = f"127.0.0.1:{free.getsockname()[1]}"
        settings = {
            "DATABASE_URL": cls.database_url,
            "PRAXIS_API_ADDRESS": cls.address,
            "COMMAND_DEVICES": "1000000001, 1000000002",
            "RUST_LOG": "off",
        }
        api = subprocess.Popen([PROGRAM], env=os.environ | settings, stdout=subprocess.DEVNULL)
        cls.addClassCleanup(api.wait)
        cls.addClassCleanup(api.terminate)
        cls.http = httpx.Client(base_url=f"http://{cls.address}/api/v1")
        cls.addClassCleanup(cls.http.close)
        for _ in range(100):
            try:
                cls.http.get("/health").raise_for_status()
                return
            except httpx.TransportError:
                time.sleep(0.1)
        raise AssertionError("The API did not start")

    @classmethod
    def prepare_database(cls) -> None:
        """For what has to be in the database before the API starts."""

    @classmethod
    def drop_database(cls, name: str) -> None:
        with psycopg.connect(cls.admin_url, autocommit=True) as admin:
            admin.execute(f"DROP DATABASE {name} WITH (FORCE)")

    @classmethod
    def connect_database(cls) -> psycopg.Connection:
        return psycopg.connect(cls.database_url, autocommit=True)

    @classmethod
    def sql(cls, statement: str) -> None:
        with cls.connect_database() as connection:
            connection.execute(statement)

    @classmethod
    def query(cls, statement: str) -> list[tuple]:
        with cls.connect_database() as connection:
            return connection.execute(statement).fetchall()
