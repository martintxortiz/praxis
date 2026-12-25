"""Runs the real API against a temporary database on the server of DATABASE_URL, which needs TimescaleDB."""

import json
import os
import socket
import subprocess
import sys
import time
import unittest
from contextlib import contextmanager
from uuid import uuid4

import httpx
from dotenv import load_dotenv
from sqlalchemy import create_engine
from sqlalchemy.engine import make_url
from websockets.exceptions import ConnectionClosed, InvalidStatus
from websockets.sync.client import connect

load_dotenv()

ORIGIN = "http://localhost:3000"
START = 1_798_000_000_123_456_000


def receive_until(viewer, is_done, seconds: float = 4) -> dict:
    """Collects live messages until the merged result is as expected."""
    seen: dict = {"values": {}, "times": {}, "treeChanged": False}
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        message = json.loads(viewer.recv(timeout=seconds))
        seen["values"] |= message["values"]
        seen["times"] |= message.get("times", {})
        seen["treeChanged"] |= message.get("treeChanged", False)
        if is_done(seen):
            return seen
    raise AssertionError(f"Only received {seen}")


class TelemetryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        server = make_url(os.environ["DATABASE_URL"])
        name = f"praxis_test_{uuid4().hex[:8]}"
        cls.admin = create_engine(server.set(database="postgres"), isolation_level="AUTOCOMMIT")
        with cls.admin.connect() as connection:
            connection.exec_driver_sql(f"CREATE DATABASE {name}")
        cls.addClassCleanup(cls.drop_database, name)
        url = server.set(database=name)
        cls.db = create_engine(url, isolation_level="AUTOCOMMIT")
        cls.sql("CREATE EXTENSION IF NOT EXISTS timescaledb")

        with socket.socket() as free:
            free.bind(("127.0.0.1", 0))
            port = free.getsockname()[1]
        cls.api = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "praxis_api.main:app", "--port", str(port), "--log-level", "critical"],
            env=os.environ | {"DATABASE_URL": url.render_as_string(hide_password=False), "ALLOWED_ORIGINS": ORIGIN},
        )
        cls.addClassCleanup(cls.api.wait)
        cls.addClassCleanup(cls.api.terminate)
        cls.ws = f"ws://127.0.0.1:{port}/api/v1/ws"
        cls.http = httpx.Client(base_url=f"http://127.0.0.1:{port}/api/v1")
        for _ in range(100):
            try:
                cls.http.get("/health").raise_for_status()
                return
            except httpx.TransportError:
                time.sleep(0.1)
        raise AssertionError("The API did not start")

    @classmethod
    def drop_database(cls, name: str) -> None:
        cls.db.dispose()
        with cls.admin.connect() as connection:
            connection.exec_driver_sql(f"DROP DATABASE {name} WITH (FORCE)")
        cls.admin.dispose()

    @classmethod
    def sql(cls, statement: str) -> None:
        with cls.db.connect() as connection:
            connection.exec_driver_sql(statement)

    def device(self, name: str, live_from: int = 0):
        return connect(f"{self.ws}/ingest/{name}?live_from={live_from}")

    @contextmanager
    def viewer(self, *channels: str):
        with connect(f"{self.ws}/live", origin=ORIGIN) as viewer:
            viewer.send(json.dumps({"channels": channels}))
            yield viewer

    def send(self, device, seq: int, values: dict, time_ns: int | None = None) -> None:
        device.send(json.dumps({"seq": seq, "time": START + seq * 1000 if time_ns is None else time_ns, "values": values}))

    def wait_for_ack(self, device, seq: int) -> None:
        while (answer := json.loads(device.recv(timeout=5))) != {"ack": seq}:
            self.assertIn("ack", answer)

    def test_confirmed_frames_are_stored_once(self) -> None:
        with self.device("daq") as device:
            self.send(device, 0, {"s_num": 1.5, "s_text": "ARMED", "s_flag": True, "s_none": None})
            self.send(device, 1, {"s_num": 2})
            self.wait_for_ack(device, 1)
        with self.device("daq", live_from=2) as device:  # a device that missed the confirmation
            self.send(device, 1, {"s_num": 2})
            self.wait_for_ack(device, 1)

        history = self.http.get("/channels/s_num/history").json()
        self.assertEqual([sample["value"] for sample in history], [2, 1.5])
        self.assertTrue(history[0]["time"].endswith(".123457Z"), history[0]["time"])
        self.assertEqual(len(self.http.get("/channels/s_num/history", params={"end": history[1]["time"]}).json()), 1)
        channels = {c["key"]: (c["device"], c["value"]) for c in self.http.get("/channels").json()}
        self.assertEqual(channels["s_num"], ("daq", 2))
        self.assertEqual([channels[key][1] for key in ("s_text", "s_flag", "s_none")], ["ARMED", 1, None])

    def test_sampled_history_keeps_the_peaks(self) -> None:
        second = START // 10**9 * 10**9
        values = [5, 1, 9, 5, None, 7]  # two samples per second
        with self.device("peaks") as device:
            for seq, value in enumerate(values):
                self.send(device, seq, {"h_a": value}, time_ns=second + seq * 5 * 10**8)
            self.wait_for_ack(device, len(values) - 1)
            self.send(device, 6, {"h_a": None}, time_ns=second + 9 * 10**9)
            self.wait_for_ack(device, 6)

        def sampled(step: float) -> list:
            return [sample["value"] for sample in self.http.get("/channels/h_a/history", params={"step": step}).json()]

        self.assertEqual(sampled(1), [None, 7, 5, 9, 1, 5])
        self.assertEqual(sampled(100), [9, 1])

    def test_new_channels_appear_in_the_tree_once(self) -> None:
        def nodes(**params) -> dict:
            found = self.http.get("/nodes", params={"tree": "Channels", **params}).json()
            return {node["content"].get("key", node["name"]): node for node in found if node["created_by"] == "rack"}

        with self.viewer() as viewer, self.device("rack") as device:
            self.send(device, 0, {"t_a": 1, "t_b": 1})
            receive_until(viewer, lambda seen: seen["treeChanged"])
            tree = nodes()
            self.assertEqual(tree.keys(), {"rack", "t_a", "t_b"})
            self.assertEqual(tree["t_a"]["parent_id"], tree["rack"]["id"])
            self.http.patch(f"/nodes/{tree['t_b']['id']}", json={"archived": True}).raise_for_status()
            self.send(device, 1, {"t_a": 2, "t_b": 2, "t_c": 2})
            self.wait_for_ack(device, 1)
        self.assertEqual(nodes().keys(), {"rack", "t_a", "t_c"})
        self.assertEqual(nodes()["t_c"]["parent_id"], tree["rack"]["id"])

    def test_the_device_decides_the_name_and_unit(self) -> None:
        def define(device, seq: int, **channels: dict) -> None:
            device.send(json.dumps({"seq": seq, "time": START, "values": {}, "channels": channels}))
            self.wait_for_ack(device, seq)

        def node() -> dict:
            nodes = self.http.get("/nodes", params={"tree": "Channels"}).json()
            return next(node for node in nodes if node["content"].get("key") == "d_fill")

        with self.device("tank") as device:
            define(device, 0, d_fill={"unit": "%"})
            self.assertEqual((node()["name"], node()["content"]["unit"]), ("d_fill", "%"))
            changes = {"name": "Renamed", "content": node()["content"] | {"unit": "x", "description": "Main tank"}}
            self.http.patch(f"/nodes/{node()['id']}", json=changes).raise_for_status()
            with self.viewer() as viewer:
                viewer.recv(timeout=5)
                define(device, 1, d_fill={"unit": "%"})
                receive_until(viewer, lambda seen: seen["treeChanged"])
            self.assertEqual(node()["name"], "d_fill")
            self.assertEqual(node()["content"], {"key": "d_fill", "unit": "%", "description": "Main tank"})
            define(device, 2, d_fill={})
            self.assertEqual(node()["content"]["unit"], "%")

    def test_viewers_get_their_channels_until_the_device_is_gone(self) -> None:
        with self.viewer("l_a", "l_none") as viewer:
            with self.device("live", live_from=5) as device:
                self.send(device, 4, {"l_a": -1})  # measured while offline
                self.wait_for_ack(device, 4)
                self.send(device, 5, {"l_a": 1, "l_b": 1})
                seen = receive_until(viewer, lambda seen: seen["values"])
                self.assertEqual((seen["values"], seen["times"]), ({"l_a": 1}, {"l_a": START // 10**6}))
                self.send(device, 6, {"l_b": 2})
                viewer.send(json.dumps({"channels": ["l_a", "l_b"]}))
                receive_until(viewer, lambda seen: seen["values"] == {"l_a": 1, "l_b": 2})
            receive_until(viewer, lambda seen: seen["values"] == {"l_a": None, "l_b": None})

    def test_bad_input_is_refused(self) -> None:
        with self.device("bad") as device:
            for bad in ("{", '{"seq":0,"time":1,"values":{"a b":1}}', '{"seq":0,"time":1,"values":{"b_x":NaN}}',
                        '{"seq":0,"time":1,"values":{"b_x":"\\u0000"}}', '{"seq":0,"time":1,"values":{"b_x":"\\ud800"}}',
                        '{"seq":0,"time":1,"values":{"b_x":[1]}}', '{"seq":0,"time":99999999999999999999,"values":{"b_x":1}}'):
                device.send(bad)
                self.assertIn("error", json.loads(device.recv(timeout=5)), bad)
            self.send(device, 0, {"b_ok": 1}, time_ns=2**63 - 1)  # and the connection still works
            self.wait_for_ack(device, 0)
        for path, origin in [("ingest/x", ORIGIN), ("ingest/a%20b", None), ("live", "http://evil.example"), ("live", None)]:
            with self.assertRaises(InvalidStatus, msg=(path, origin)), connect(f"{self.ws}/{path}", origin=origin):
                pass

    def test_live_values_continue_while_the_database_fails(self) -> None:
        with self.viewer("f_a") as viewer, self.device("failing") as device:
            self.sql("ALTER TABLE sample RENAME TO sample_away")
            try:
                self.send(device, 0, {"f_a": 7})
                receive_until(viewer, lambda seen: seen["values"] == {"f_a": 7})
                time.sleep(0.3)
                self.assertFalse(self.http.get("/health").json()["is_storing"])
            finally:
                self.sql("ALTER TABLE sample_away RENAME TO sample")
            self.wait_for_ack(device, 0)
        self.assertEqual(self.http.get("/health").json() | {"timestamp": ""}, {"status": "ok", "timestamp": "", "is_storing": True, "queued_samples": 0})
        self.assertEqual(len(self.http.get("/channels/f_a/history").json()), 1)

    def test_a_silent_device_is_disconnected(self) -> None:
        with self.viewer("q_a") as viewer, self.device("quiet") as device:
            self.send(device, 0, {"q_a": 1})
            receive_until(viewer, lambda seen: seen["values"] == {"q_a": None}, seconds=7)
            with self.assertRaises(ConnectionClosed):
                while True:
                    device.recv(timeout=2)


if __name__ == "__main__":
    unittest.main()
