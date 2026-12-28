import json
import subprocess
import threading
import time
import unittest

import httpx
from server import PROGRAM, DeviceTestCase, setUpModule  # noqa: F401, unittest calls setUpModule

DAY = 86_400
ROWS = 20_000


class StorageTestCase(DeviceTestCase):
    admin: httpx.Client

    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        cls.admin = cls.log_in_as_admin()
        # The tests decide what is compressed.
        cls.sql("SELECT alter_job(job_id, scheduled => false) FROM timescaledb_information.jobs WHERE hypertable_name = 'sample'")

    @classmethod
    def fill(cls, device: str, channel: str, days_ago: int, rows: int = ROWS) -> None:
        """Stores one sample per second from noon on, in values that cannot be compressed well."""
        cls.sql(f"INSERT INTO sample (time, channel, value, device, received) SELECT date_trunc('day', now(), 'UTC') - interval '{days_ago} days' "
                f"+ interval '1 s' * n, '{channel}', random(), '{device}', now() - interval '1 h' FROM generate_series(1, {rows}) AS n")

    @classmethod
    def compress(cls, days_ago: int) -> None:
        cls.sql(f"SELECT compress_chunk(chunk) FROM show_chunks('sample', older_than => date_trunc('day', now(), 'UTC') - interval '{days_ago - 1} days') "
                "AS chunk")

    def chunks(self) -> dict[bool, int]:
        """The bytes of the compressed and of the other chunks."""
        return dict(self.query("SELECT is_compressed, sum(total_bytes)::int8 FROM timescaledb_information.chunks "
                               "JOIN chunks_detailed_size('sample') USING (chunk_schema, chunk_name) GROUP BY is_compressed"))

    def sources(self) -> dict[str, dict]:
        """What takes how much space, once nothing is measured or deleted anymore."""
        deadline = time.monotonic() + 30
        while (answer := self.admin.get("/data").raise_for_status().json())["is_busy"]:
            self.assertLess(time.monotonic(), deadline, answer)
            time.sleep(0.05)
        return {source["device"]: source for source in answer["sources"]}

    def samples(self, condition: str) -> int:
        return self.query(f"SELECT count(*) FROM sample WHERE {condition}")[0][0]

    def events(self) -> list[dict]:
        """The events that a browser gets."""
        with self.viewer() as viewer:
            while "events" not in (message := json.loads(viewer.recv(timeout=5))):
                pass
            return message["events"]


class SourceTests(StorageTestCase):
    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        cls.sql("SET timezone = 'UTC'")
        for device in ("2000000101", "2000000102", "simulator"):
            for days_ago in (4, 3, 2):
                cls.fill(device, f"c_{device}", days_ago)
        # Two devices in the same batch, because the channel moved to another one. TimescaleDB has to unpack such a batch.
        cls.fill("2000000101", "c_moved", 3, rows=700)
        cls.sql("UPDATE sample SET device = '2000000102' WHERE channel = 'c_moved' AND value < 0.5")
        cls.compress(3)
        for days_ago in (3, 2):
            cls.fill("2000000101", "c_late", days_ago, rows=500)  # after the day was compressed

    def test_one_source_is_measured_and_deleted(self) -> None:
        for device in ("2000000101", "2000000102"):
            with self.device(device, session="a") as socket:
                self.send(socket, 0, {f"live_{device}": 1}, time_ns=time.time_ns())
                self.wait_for_ack(socket, 0)
                socket.send(json.dumps({"commands": {f"set_{device}": {"type": "int"}}}))
                self.wait_until(lambda: self.http.post(f"/commands/set_{device}", json={"value": "wrong type"}).status_code == 422)  # noqa: B023
                threading.Thread(target=self.http.post, args=(f"/commands/set_{device}",), kwargs={"json": {"value": 1}}).start()
                while "command" not in (message := json.loads(socket.recv(timeout=5))):
                    pass
                socket.send(json.dumps({"result": {"id": message["command"]["id"], "ok": True}}))
                self.wait_until(lambda: self.http.get("/commands", params={"key": f"set_{device}"}).json())  # noqa: B023
        self.wait_until(lambda: self.query("SELECT count(*) FROM event WHERE key LIKE 'connection:%' AND ended_at IS NULL") == [(2,)])

        first = self.admin.get("/data").json()
        self.assertEqual((first["sources"], first["is_busy"]), (None, True))
        before, moved = self.sources(), self.samples("channel = 'c_moved' AND device = '2000000102'")
        self.assertEqual(
            {device: (source["name"], source["samples"], source["is_deleting"], source["commands"]) for device, source in before.items()},
            {
                "2000000101": ("Device 2000000101", 3 * ROWS + 700 - moved + 2 * 500 + 1, False, 1),
                "2000000102": ("Device 2000000102", 3 * ROWS + moved + 1, False, 1),
                "simulator": ("simulator", 3 * ROWS, False, 0),
                "2000000029": ("Device 2000000029", 0, False, 0),  # of the setup, and only has events
            },
        )
        self.assertGreater(before["2000000101"]["events"], 0)
        sizes = self.chunks()
        self.assertAlmostEqual(sum(source["bytes"] for source in before.values()) / sum(sizes.values()), 1, delta=0.1)
        first_day, last_day = self.query("SELECT date_trunc('day', now()) - interval '4 days', date_trunc('day', now()) + interval '1 day'")[0]
        self.assertEqual((before["2000000101"]["start"], before["2000000101"]["end"]),
                         (f"{first_day:%Y-%m-%d}T00:00:00Z", f"{last_day:%Y-%m-%d}T00:00:00Z"))
        self.assertEqual(before["simulator"]["end"], f"{last_day.fromtimestamp(last_day.timestamp() - 2 * DAY, last_day.tzinfo):%Y-%m-%d}T00:00:00Z")

        self.assertEqual(self.admin.delete("/data/2000000101").status_code, 202)
        self.assertTrue(self.admin.get("/data").json()["is_busy"])
        after = self.sources()
        self.assertEqual(after.keys(), {"2000000102", "simulator", "2000000029"})
        self.assertEqual({device: source["samples"] for device, source in after.items()},
                         {"2000000102": before["2000000102"]["samples"], "simulator": 3 * ROWS, "2000000029": 0})
        self.assertEqual(self.samples("device = '2000000101'"), 0)
        smaller = self.chunks()
        for is_compressed in (True, False):
            self.assertLess(smaller[is_compressed] / sizes[is_compressed], 0.75, (sizes, smaller))
        self.assertAlmostEqual(sum(source["bytes"] for source in after.values()) / sum(smaller.values()), 1, delta=0.15)
        self.assertEqual(self.query("SELECT DISTINCT device FROM command_log"), [("2000000102",)])

        # The alert that it is not connected stays, and so does what Praxis needs when it connects again.
        about_device = "device = '2000000101'"
        self.assertEqual(self.query(f"SELECT key FROM event WHERE {about_device}"), [("connection:2000000101",)])
        self.assertEqual(self.query(f"SELECT count(*) FROM device_session WHERE {about_device}"), [(1,)])
        self.assertEqual(self.query(f"SELECT count(*) FROM clock_offset WHERE {about_device}"), [(1,)])

        # The memory of the API has the same.
        events = self.events()
        self.assertEqual([event["end"] for event in events if event["device"] == "2000000101"], [None])
        self.assertGreater(len([event for event in events if event["device"] == "2000000102"]), 1)
        self.assertEqual(events[-1]["text"], "admin deleted the recorded data of Device 2000000101")
        with self.viewer("live_2000000101", "live_2000000102") as viewer:
            values: dict = {}
            while not values:
                values = json.loads(viewer.recv(timeout=5))["values"]
        self.assertEqual(values, {"live_2000000102": 1})

        with self.device("2000000101", live_from=1, session="a") as device:
            self.send(device, 1, {"live_2000000101": 2})
            self.wait_for_ack(device, 1)
        self.assertEqual(self.query("SELECT * FROM telemetry_gap"), [])


class EverythingTests(StorageTestCase):
    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        for device in ("2000000101", "simulator"):
            for days_ago in (3, 2):
                cls.fill(device, f"c_{device}", days_ago)
        cls.compress(3)

    def test_everything_is_deleted_but_the_trees(self) -> None:
        with self.device("2000000101") as device:
            self.send(device, 0, {"c_2000000101": 1})
            self.wait_for_ack(device, 0)
        nodes = self.http.get("/nodes").json()
        self.assertEqual(self.sources().keys(), {"2000000101", "simulator", "2000000029"})  # the last one is of the setup
        self.assertEqual(self.admin.delete("/data").status_code, 202)
        self.assertEqual(self.sources(), {})
        self.assertEqual((self.samples("true"), self.chunks()), (0, {}))
        self.assertEqual(self.query("SELECT text FROM event WHERE ended_at IS NOT NULL"), [("admin deleted all recorded data",)])
        self.assertEqual(self.http.get("/nodes").json(), nodes)

        # A deletion continues when the API starts again, and here it is another one that starts.
        self.fill("simulator", "c_simulator", 3, rows=100)
        self.sql("INSERT INTO deletion (everything, devices, channels, requested_by, api_time) VALUES (false, '{simulator}', '{}', 'admin', now())")
        time.sleep(0.5)
        self.assertEqual(self.samples("true"), 100)
        other = subprocess.Popen([PROGRAM], env=self.settings | {"PRAXIS_API_ADDRESS": "127.0.0.1:0"}, stdout=subprocess.DEVNULL)
        self.addCleanup(other.wait)
        self.addCleanup(other.terminate)
        self.wait_until(lambda: not self.query("SELECT * FROM deletion"))
        self.assertEqual(self.samples("true"), 0)


class RecordingTests(StorageTestCase):
    """A device that goes on during a deletion."""

    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        for days_ago in (3, 0):
            cls.fill("2000000103", "c_busy", days_ago, rows=80_000)
        cls.compress(3)

    def test_recording_goes_on(self) -> None:
        sent: dict[int, float] = {}
        delays: list[float] = []
        is_done = threading.Event()

        def confirm(device) -> None:
            last = -1
            while not is_done.is_set() or last < max(sent):
                answer = json.loads(device.recv(timeout=5))
                for seq in range(last + 1, answer["ack"] + 1):
                    delays.append(time.monotonic() - sent[seq])
                last = answer["ack"]

        def record(device) -> None:
            while not is_done.is_set():
                seq = len(sent)
                sent[seq] = time.monotonic()
                self.send(device, seq, {"c_live": seq, "c_old_day": seq}, time_ns=time.time_ns())
                time.sleep(0.005)

        with self.device("2000000103", session="b") as device:
            tasks = [threading.Thread(target=task, args=(device,)) for task in (record, confirm)]
            for task in tasks:
                task.start()
            time.sleep(0.5)
            self.assertTrue(self.sources()["2000000103"]["is_connected"])
            # Reads every chunk until the end, like a backup. Nothing can be dropped or rewritten in the meantime.
            with self.connect_database() as backup:
                backup.execute("BEGIN ISOLATION LEVEL REPEATABLE READ")
                backup.execute("SELECT count(*) FROM sample")
                last_before = max(sent)
                self.assertEqual(self.admin.delete("/data/2000000103").status_code, 202)
                first_after = max(sent) + 1
                self.wait_until(lambda: self.samples("channel = 'c_busy'") == 0)
                time.sleep(1.5)
                self.assertTrue(self.admin.get("/data").json()["is_busy"])
            source = self.sources()["2000000103"]
            time.sleep(0.3)
            is_done.set()
            for task in tasks:
                task.join()

        stored = {int(value) for (value,) in self.query("SELECT value FROM sample WHERE channel = 'c_live'")}
        self.assertGreaterEqual(stored, set(range(first_after, len(sent))))
        self.assertFalse(stored & set(range(last_before - 20)), "Samples from before the deletion are still there")
        self.assertEqual(len(delays), len(sent))
        self.assertLess(max(delays), 2)
        self.assertLess(source["samples"], 80_000)
        self.assertEqual(self.query("SELECT * FROM telemetry_gap"), [])
        self.assertEqual(self.query("SELECT text FROM event WHERE level = 'critical' AND key = 'storing'"), [])
        self.assertLess(sum(self.chunks().values()), 5_000_000)
        print(f"\nThe slowest confirmation during a deletion took {max(delays):.3f} s")


if __name__ == "__main__":
    unittest.main()
