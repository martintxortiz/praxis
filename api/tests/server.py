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
from psycopg.rows import TupleRow

FOLDER = Path(__file__).parents[1]
PASSWORD = "correct horse battery staple"
ADMIN_PASSWORD = "the first user has this one"
PROGRAM = FOLDER / "target/debug" / ("praxis-api.exe" if os.name == "nt" else "praxis-api")


def setUpModule() -> None:
    subprocess.run(["cargo", "build", "--quiet"], cwd=FOLDER, check=True)


class ApiTestCase(unittest.TestCase):
    """All tests of a class share one API, and are logged in as "tester"."""

    admin_url: str
    database_url: str
    settings: dict[str, str]
    address: str
    http: httpx.Client
    cookie: dict[str, str]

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
        cls.settings = os.environ | {
            "DATABASE_URL": cls.database_url,
            "PRAXIS_API_ADDRESS": cls.address,
            "PRAXIS_ADMIN_PASSWORD": ADMIN_PASSWORD,
            "RUST_LOG": "off",
        }
        api = subprocess.Popen([PROGRAM], env=cls.settings, stdout=subprocess.DEVNULL)
        cls.addClassCleanup(api.wait)
        cls.addClassCleanup(api.terminate)
        cls.http = httpx.Client(base_url=f"http://{cls.address}/api/v1")
        cls.addClassCleanup(cls.http.close)
        for _ in range(100):
            try:
                cls.http.get("/health").raise_for_status()
                break
            except httpx.TransportError:
                time.sleep(0.1)
        else:
            raise AssertionError("The API did not start")
        cls.manage("add-user", "tester", PASSWORD)
        cls.log_in(cls.http)
        cls.cookie = {"Cookie": f"praxis_session={cls.http.cookies['praxis_session']}"}

    @classmethod
    def manage(cls, action: str, name: str, password: str = "") -> str:
        """Runs a command of the program, and returns what it prints."""
        command = (PROGRAM, action, name)
        return subprocess.run(command, env=cls.settings, input=password, text=True, capture_output=True, check=True).stdout.strip()

    @classmethod
    def log_in(cls, client: httpx.Client, name: str = "tester", password: str = PASSWORD) -> httpx.Response:
        # Like a browser on a page without https. Otherwise the client does not send the cookie back.
        answer = client.post("/login", json={"name": name, "password": password}, headers={"Origin": f"http://{cls.address}"})
        return answer.raise_for_status()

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
    def query(cls, statement: str) -> list[TupleRow]:
        with cls.connect_database() as connection:
            return connection.execute(statement).fetchall()
