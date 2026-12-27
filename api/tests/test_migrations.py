import time
import unittest

from server import FOLDER, ApiTestCase, setUpModule  # noqa: F401, unittest calls setUpModule


class MigrationTests(ApiTestCase):
    @classmethod
    def prepare_database(cls) -> None:
        """Makes a database like the one of an older API, which had an event."""
        for number in range(1, 5):
            (path,) = (FOLDER / "migrations").glob(f"{number:04}_*.sql")
            cls.sql(path.read_text(encoding="utf8"))
        cls.sql("CREATE TABLE alembic_version (version_num VARCHAR(32) NOT NULL, CONSTRAINT alembic_version_pkc PRIMARY KEY (version_num))")
        cls.sql("INSERT INTO alembic_version VALUES ('0004')")
        cls.sql("INSERT INTO event VALUES (gen_random_uuid(), 'praxis', 'info', '', 'Old', now(), now())")
        for minutes in (2, 1):  # the end of the first was lost, and the device is not in the tree
            cls.sql(f"INSERT INTO event VALUES (gen_random_uuid(), 'praxis', 'critical', 'connection:2000000001', 'Lost', now() - interval '{minutes} min')")

    def test_an_older_database_is_brought_up_to_date(self) -> None:
        self.assertEqual(self.query("SELECT version_num FROM alembic_version"), [("0006",)])
        self.assertEqual(self.query("SELECT system, text FROM event WHERE key = ''"), [("Praxis", "Old")])
        self.assertEqual(self.query("SELECT DISTINCT device FROM event ORDER BY device"), [("2000000001",), (None,)])
        self.assertEqual({node["name"] for node in self.http.get("/nodes").json()}, {"Workspaces", "Channels", "Devices"})

    def test_alerts_that_nobody_could_end_are_ended(self) -> None:
        deadline = time.monotonic() + 10
        while self.query("SELECT 1 FROM event WHERE ended_at IS NULL"):
            self.assertLess(time.monotonic(), deadline)
            time.sleep(0.2)
        first, second = self.query("SELECT started_at, ended_at FROM event WHERE key = 'connection:2000000001' ORDER BY started_at")
        self.assertEqual(first[1], second[0])


if __name__ == "__main__":
    unittest.main()
