import json
import subprocess
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx
import psycopg
from server import PROGRAM, DeviceTestCase, setUpModule  # noqa: F401


class RestartCase(DeviceTestCase):
    def restart(self) -> None:
        api = subprocess.Popen([PROGRAM], env=self.settings, stdout=subprocess.DEVNULL)
        self.addCleanup(api.wait)
        self.addCleanup(api.terminate)
        self.api = api

        def ready() -> bool:
            try:
                return self.http.get("/health").is_success
            except httpx.TransportError:
                return False

        self.wait_until(ready)


class JournalTests(RestartCase):
    def test_commands_and_event_transitions_survive_a_kill_and_a_torn_tail(self) -> None:
        with self.device("2000000090", session="control") as device, ThreadPoolExecutor() as pool, self.connect_database() as db:
            device.send(json.dumps({"commands": {"fire": {"type": "bool"}}}))
            self.send(device, 0, {})
            self.wait_for_ack(device, 0)
            db.execute("BEGIN")
            db.execute("LOCK TABLE command_log, event")
            result = pool.submit(self.http.post, "/commands/fire", json={"value": True})
            command = json.loads(device.recv(timeout=5))["command"]
            # The record must precede dispatch, even if the device never answers.
            path, = Path(self.settings["PRAXIS_JOURNAL_DIR"]).glob("*.jsonl")
            self.assertIn(command["id"], path.read_text())
            device.send(json.dumps({"result": {"id": command["id"], "ok": True}}))
            self.assertEqual(result.result().json()["outcome"], "succeeded")
            alarm = {"type": "bool", "event": {"system": "Tank", "text": "Pressure", "level": "critical"}}
            frame = json.dumps({"seq": 1, "times": [time.time_ns(), time.time_ns() + 10000],
                                "columns": {"over": [True, False]}, "channels": {"over": alarm}})
            device.send(frame)
            self.wait_for_ack(device, 1)
            self.api.kill()
            self.api.wait(timeout=5)
            saved = path.read_bytes()
            self.assertIn(b"EventEnded", saved)
            path.write_bytes(saved + b'{"CommandSent":')
            db.execute("ROLLBACK")
        self.restart()
        commands = "SELECT key, outcome, answered_at IS NOT NULL FROM command_log"
        events = "SELECT text, ended_at IS NOT NULL FROM event WHERE key = 'over'"
        self.assertEqual(self.query(commands), [("fire", "succeeded", True)])
        self.assertEqual(self.query(events), [("Pressure", True)])
        # A kill after commit and before truncation leaves a complete batch on disk.
        self.api.kill()
        self.api.wait(timeout=5)
        path.write_bytes(saved)
        self.restart()
        self.assertEqual(self.query(commands), [("fire", "succeeded", True)])
        self.assertEqual(self.query(events), [("Pressure", True)])
        self.assertEqual(path.stat().st_size, 0)
        with self.device("2000000090", session="control", live_from=2) as device:
            device.send(frame)
            self.wait_for_ack(device, 1)
        self.api.terminate()
        self.api.wait(timeout=10)
        self.assertEqual(self.query(events), [("Pressure", True)])
        self.assertFalse(self.query("SELECT * FROM telemetry_gap"))


class RefusedRecordTests(RestartCase):
    def test_a_record_that_the_database_refuses_does_not_hold_back_the_others(self) -> None:
        alert = "SELECT ended_at IS NOT NULL FROM event WHERE key = 'journal_delivery'"
        with self.device("2000000093", session="refused") as device, ThreadPoolExecutor() as pool:
            device.send(json.dumps({"commands": {"refused": {"type": "bool"}, "stored": {"type": "bool"}}}))
            self.send(device, 0, {})
            self.wait_for_ack(device, 0)
            self.sql("ALTER TABLE command_log ADD CHECK (key <> 'refused')")
            for key in ("refused", "stored"):
                result = pool.submit(self.http.post, f"/commands/{key}", json={"value": True})
                command = json.loads(device.recv(timeout=5))["command"]
                device.send(json.dumps({"result": {"id": command["id"], "ok": True}}))
                self.assertEqual(result.result().json()["outcome"], "succeeded")
            self.wait_until(lambda: self.query("SELECT key, outcome FROM command_log") == [("stored", "succeeded")])
            rejected = (Path(self.settings["PRAXIS_JOURNAL_DIR"]) / "rejected.log").read_text().splitlines()
            self.assertEqual([json.loads(line)["CommandSent"]["key"] for line in rejected], ["refused"])
            self.assertEqual(self.query("SELECT count(*) FROM event WHERE text LIKE 'The database refused%'"), [(1,)])
            # The operator sees a delivery that stops, and its end.
            self.sql("ALTER TABLE command_log RENAME TO command_away")
            try:
                pool.submit(self.http.post, "/commands/stored", json={"value": True})
                self.wait_until(lambda: not self.http.get("/health").json()["is_journaling"])
                time.sleep(1.5)  # The check for alerts runs once a second.
            finally:
                self.sql("ALTER TABLE command_away RENAME TO command_log")
            self.wait_until(lambda: self.query(alert) == [(True,)])
        self.api.kill()
        self.api.wait(timeout=5)
        self.restart()


class IdleTests(RestartCase):
    def test_an_idle_api_reports_a_database_that_is_away(self) -> None:
        name = self.query("SELECT current_database()")[0][0]
        storing = lambda: self.http.get("/health").json()["is_storing"]  # noqa: E731
        self.assertTrue(storing())
        with psycopg.connect(self.admin_url, autocommit=True) as admin:
            admin.execute(f"ALTER DATABASE {name} ALLOW_CONNECTIONS false")
            try:
                admin.execute("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = %s", (name,))
                self.wait_until(lambda: not storing(), 15)
            finally:
                admin.execute(f"ALTER DATABASE {name} ALLOW_CONNECTIONS true")
        self.wait_until(storing, 15)
        alert = "SELECT ended_at IS NOT NULL FROM event WHERE key = 'storing'"
        self.wait_until(lambda: self.query(alert) == [(True,)])


class CommittedFramesTests(RestartCase):
    def test_an_unread_acknowledgement_after_a_kill_does_not_duplicate_a_loss(self) -> None:
        stamp = time.time_ns()
        with self.device("2000000091", session="step") as device:
            for seq in range(2):
                self.send(device, seq, {"pressure": seq}, stamp)
            self.wait_until(lambda: self.query("SELECT seq FROM device_session WHERE session = 'step'") == [(1,)])
            self.api.kill()
            self.api.wait(timeout=5)
        self.restart()
        with self.device("2000000091", session="step", live_from=2) as device:
            for seq in range(2):
                self.send(device, seq, {"pressure": seq}, stamp)
            self.wait_for_ack(device, 1)
        self.assertEqual(self.query("SELECT value FROM sample"), [(0,)])
        self.assertEqual(self.query("SELECT first_seq, conflicting_samples FROM telemetry_gap"), [(1, 1)])
        self.assertEqual(self.query("SELECT count(*) FROM event WHERE text LIKE '%discarded 1 sample%'"), [(1,)])


@unittest.skipUnless(Path("/dev/full").exists(), "The test uses the Linux full disk device")
class FullJournalTests(RestartCase):
    def test_a_full_journal_refuses_a_command_before_dispatch(self) -> None:
        self.api.terminate()
        self.api.wait(timeout=10)
        path, = Path(self.settings["PRAXIS_JOURNAL_DIR"]).glob("*.jsonl")
        path.unlink()
        path.symlink_to("/dev/full")
        self.restart()
        with self.device("2000000092", session="full") as device:
            device.send(json.dumps({"commands": {"stop": {"type": "bool"}}}))
            self.send(device, 0, {})
            self.wait_for_ack(device, 0)
            response = self.http.post("/commands/stop", json={"value": True})
            self.assertEqual(response.status_code, 503)
            self.assertFalse(self.http.get("/health").json()["is_journaling"])
            alarm = {"type": "bool", "event": {"system": "Tank", "text": "Pressure", "level": "critical"}}
            device.send(json.dumps({"seq": 1, "time": time.time_ns(), "values": {"hot": True}, "channels": {"hot": alarm}}))
            self.wait_until(lambda: self.query("SELECT value FROM sample WHERE channel = 'hot'") == [(1,)])
            # Neither the command nor an acknowledgement for the unsaved alarm may reach the device.
            with self.assertRaises(TimeoutError):
                device.recv(timeout=0.25)
        self.assertFalse(self.query("SELECT * FROM command_log"))
