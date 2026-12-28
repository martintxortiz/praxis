import hashlib
import json
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager

import httpx
from psycopg.errors import UniqueViolation
from server import ApiTestCase, setUpModule  # noqa: F401, unittest calls setUpModule
from websockets.exceptions import ConnectionClosed, InvalidStatus
from websockets.sync.client import connect

START = 1_798_000_000_123_456_000
KEY = "praxis_test"


def receive_until(viewer, is_done, seconds: float = 4) -> dict:
    """Collects live messages until the merged result is as expected."""
    seen: dict = {"values": {}, "times": {}, "ages": {}, "treeChanged": False}
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        message = json.loads(viewer.recv(timeout=seconds))
        seen["values"] |= message["values"]
        seen["times"] |= message.get("times", {})
        seen["ages"] |= message.get("ages", {})
        seen["treeChanged"] |= message.get("treeChanged", False)
        if is_done(seen):
            return seen
    raise AssertionError(f"Only received {seen}")


class TelemetryTests(ApiTestCase):
    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        cls.ws = f"ws://{cls.address}/api/v1/ws"
        cls.origin = f"http://{cls.address}"
        cls.allow(*range(1_000_000_001, 1_000_000_010), *range(2_000_000_001, 2_000_000_030))

    @classmethod
    def allow(cls, *devices: int) -> None:
        """Gives all of them the same key, and waits until the API knows."""
        hash = hashlib.sha256(KEY.encode()).hexdigest()
        for device in devices:
            cls.sql(f"INSERT INTO device_key (device, key_hash) VALUES ('{device}', '\\x{hash}')")
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            try:
                with cls.device(str(devices[-1])):
                    return
            except InvalidStatus:
                time.sleep(0.2)
        raise AssertionError("The API did not read the keys")

    def wait_until(self, is_done) -> None:
        """For what the API writes in the background."""
        deadline = time.monotonic() + 5
        while not is_done():
            self.assertLess(time.monotonic(), deadline)
            time.sleep(0.05)

    def sent(self, key: str) -> list[tuple]:
        """What was recorded about a command, newest first."""
        records = self.http.get("/commands", params={"key": key}).raise_for_status().json()
        return [(r["device"], r["value"], r["priority"], r["outcome"], r["error"], r["answered_at"] is not None) for r in records]

    @classmethod
    def device(cls, name: str, live_from: int = 0, session: str = ""):
        headers = {"Authorization": f"Bearer {KEY}"}
        return connect(f"{cls.ws}/ingest/{name}?live_from={live_from}&session={session}", additional_headers=headers)

    @contextmanager
    def viewer(self, *channels: str):
        with connect(f"{self.ws}/live", origin=self.origin, additional_headers=self.cookie) as viewer:
            viewer.send(json.dumps({"channels": channels}))
            yield viewer

    def send(self, device, seq: int, values: dict, time_ns: int | None = None) -> None:
        device.send(json.dumps({"seq": seq, "time": START + seq * 1000 if time_ns is None else time_ns, "values": values}))

    def wait_for_ack(self, device, seq: int) -> None:
        while (answer := json.loads(device.recv(timeout=5))) != {"ack": seq}:
            self.assertIn("ack", answer)

    def test_confirmed_frames_are_stored_once(self) -> None:
        with self.device("2000000001") as device:
            self.send(device, 0, {"s_num": 1.5, "s_text": "ARMED", "s_flag": True, "s_none": None})
            self.send(device, 1, {"s_num": 2})
            self.wait_for_ack(device, 1)
        with self.device("2000000001", live_from=2) as device:  # a device that missed the confirmation
            self.send(device, 1, {"s_num": 2})
            self.wait_for_ack(device, 1)

        history = self.http.get("/channels/s_num/history").json()
        self.assertEqual([sample["value"] for sample in history], [2, 1.5])
        self.assertTrue(history[0]["time"].endswith(".123457Z"), history[0]["time"])
        self.assertEqual(len(self.http.get("/channels/s_num/history", params={"end": history[1]["time"]}).json()), 1)
        channels = {c["key"]: (c["device"], c["value"]) for c in self.http.get("/channels").json()}
        self.assertEqual(channels["s_num"], ("2000000001", 2))
        self.assertEqual([channels[key][1] for key in ("s_text", "s_flag", "s_none")], ["ARMED", 1, None])

    def test_sampled_history_keeps_the_peaks(self) -> None:
        second = START // 10**9 * 10**9
        values = [5, 1, 9, 5, None, 7]  # two samples per second
        with self.device("2000000002") as device:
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
            return {node["content"].get("key", node["name"]): node for node in found if node["created_by"] == "2000000003"}

        with self.viewer() as viewer, self.device("2000000003") as device:
            self.send(device, 0, {"t_a": 1, "t_b": 1})
            receive_until(viewer, lambda seen: seen["treeChanged"])
            tree = nodes()
            self.assertEqual(tree.keys(), {"Device 2000000003", "t_a", "t_b"})
            self.assertEqual(tree["t_a"]["parent_id"], tree["Device 2000000003"]["id"])
            self.http.patch(f"/nodes/{tree['t_b']['id']}", json={"archived": True}).raise_for_status()
            self.http.patch(f"/nodes/{tree['Device 2000000003']['id']}", json={"name": "Valve rack"}).raise_for_status()
            self.send(device, 1, {"t_a": 2, "t_b": 2, "t_c": 2})
            self.wait_for_ack(device, 1)
        self.assertEqual(nodes().keys(), {"Valve rack", "t_a", "t_c"})
        self.assertEqual(nodes()["t_c"]["parent_id"], tree["Device 2000000003"]["id"])

    def test_devices_are_created_by_a_user_or_when_they_connect(self) -> None:
        def devices() -> dict:
            return {device["id"]: device["name"] for device in self.http.get("/devices").json()}

        root = next(n for n in self.http.get("/nodes", params={"tree": "Devices"}).json() if n["type"] == "ROOT")
        with self.viewer() as viewer:
            viewer.recv(timeout=5)
            body = {"name": "Pad controller", "type": "DEVICE", "parent_id": root["id"]}
            node = self.http.post("/nodes", json=body).raise_for_status().json()
            receive_until(viewer, lambda seen: seen["treeChanged"])
        id = int(node["content"]["key"])
        self.assertEqual(self.http.get(f"/devices/{id}").json(), {"id": id, "name": "Pad controller"})
        self.assertEqual(self.http.get("/devices/2999999999").status_code, 404)

        self.allow(id)
        for device_id in (id, 2_000_000_011):
            with self.device(str(device_id)) as device:
                self.send(device, 0, {f"v_{device_id}": 1})
                self.wait_for_ack(device, 0)
        self.assertEqual((devices()[id], devices()[2_000_000_011]), ("Pad controller", "Device 2000000011"))
        channels = self.http.get("/nodes", params={"tree": "Channels", "type": "GROUP"}).json()
        self.assertIn("Pad controller", [folder["name"] for folder in channels])

        # An archived device keeps its ID, also when it connects again.
        self.http.patch(f"/nodes/{node['id']}", json={"archived": True}).raise_for_status()
        with self.device(str(id)) as device:
            self.send(device, 0, {})
            self.wait_for_ack(device, 0)
        self.assertNotIn(id, devices())
        with self.assertRaises(UniqueViolation):
            self.sql(f"INSERT INTO node (id, name, type, content, created_at, updated_at) "
                     f"SELECT gen_random_uuid(), name, type, content, created_at, updated_at FROM node WHERE id = '{node['id']}'")

    def test_the_device_decides_the_name_and_unit(self) -> None:
        def define(device, seq: int, **channels: dict) -> None:
            device.send(json.dumps({"seq": seq, "time": START, "values": {}, "channels": channels}))
            self.wait_for_ack(device, seq)

        def node() -> dict:
            nodes = self.http.get("/nodes", params={"tree": "Channels"}).json()
            return next(node for node in nodes if node["content"].get("key") == "d_fill")

        with self.device("2000000004") as device:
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

    def test_viewers_get_their_channels_and_the_age_of_old_values(self) -> None:
        with self.viewer("l_a", "l_none") as viewer:
            with self.device("2000000005", live_from=5) as device:
                self.send(device, 4, {"l_a": -1})  # measured while offline
                self.wait_for_ack(device, 4)
                self.send(device, 5, {"l_a": 1, "l_b": 1})
                seen = receive_until(viewer, lambda seen: seen["values"])
                self.assertEqual((seen["values"], seen["times"]), ({"l_a": 1}, {"l_a": (START + 5000) / 10**6}))
                self.send(device, 6, {"l_b": 2})
                viewer.send(json.dumps({"channels": ["l_a", "l_b"]}))
                receive_until(viewer, lambda seen: seen["values"] == {"l_a": 1, "l_b": 2})
                self.assertEqual(seen["ages"], {})
            time.sleep(1.1)
            viewer.send(json.dumps({"channels": ["l_a"]}))  # the device is gone, but its last value is not
            seen = receive_until(viewer, lambda seen: seen["values"])
            self.assertEqual(seen["values"], {"l_a": 1})
            self.assertTrue(1000 <= seen["ages"]["l_a"] < 5000, seen["ages"])

    def test_other_sites_cannot_send_commands(self) -> None:
        """Browsers only let another site send JSON after asking for permission, which the API never gives."""
        with self.device("1000000001") as device:
            self.announce(device, c_site="bool")
            for type in (None, "text/plain", "application/x-www-form-urlencoded", "multipart/form-data"):
                headers = {"Content-Type": type} if type else {}
                answer = self.http.post("/commands/c_site", content='{"value": true}', headers=headers)
                self.assertEqual(answer.status_code, 422, type)
            with self.assertRaises(TimeoutError):
                device.recv(timeout=0.3)
        asked = {"Origin": "https://evil.example", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type"}
        answer = self.http.options("/commands/c_site", headers=asked)
        self.assertNotIn("access-control-allow-origin", answer.headers)

    def test_bad_input_is_refused(self) -> None:
        with self.device("2000000006") as device:
            for bad in ("{", '{"seq":0,"time":1,"values":{"a b":1}}', '{"seq":0,"time":1,"values":{"b_x":NaN}}',
                        '{"seq":0,"time":1,"values":{"b_x":"\\u0000"}}', '{"seq":0,"time":1,"values":{"b_x":"\\ud800"}}',
                        '{"seq":0,"time":1,"values":{"b_x":[1]}}', '{"seq":0,"time":99999999999999999999,"values":{"b_x":1}}'):
                device.send(bad)
                self.assertIn("error", json.loads(device.recv(timeout=5)), bad)
            device.send(" " * 1_000_001)
            self.assertIn("error", json.loads(device.recv(timeout=5)))
            device.send(json.dumps({"seq": 0, "time": 1, "values": {"x" * 900_000: 1}}))
            self.assertLess(len(device.recv(timeout=5)), 1000, "an answer does not repeat all of a long text")
            self.send(device, 0, {"b_ok": 1}, time_ns=2**63 - 1)  # and the connection still works
            self.wait_for_ack(device, 0)
        for path, origin in [("ingest/2000000006", self.origin), ("ingest/simulator", None), ("ingest/123", None), ("live", "http://evil.example"), ("live", None)]:
            with self.assertRaises(InvalidStatus, msg=(path, origin)), connect(
                f"{self.ws}/{path}", origin=origin, additional_headers=self.cookie
            ):
                pass

    def test_a_proxy_can_be_between_the_page_and_the_api(self) -> None:
        headers = self.cookie | {"X-Forwarded-Host": "praxis.example.com"}
        with connect(f"{self.ws}/live", origin="https://praxis.example.com", additional_headers=headers) as viewer:
            self.assertEqual(json.loads(viewer.recv(timeout=5))["values"], {})
        with self.assertRaises(InvalidStatus), connect(f"{self.ws}/live", origin="https://evil.example", additional_headers=headers):
            pass

    def test_viewers_get_the_peaks_between_two_messages(self) -> None:
        with self.viewer("k_a") as viewer, self.device("2000000013") as device:
            for seq in range(400):
                self.send(device, seq, {"k_a": 500 if seq == 201 else -500 if seq == 207 else 20 + seq % 2})
            newest = START // 10**6 + 0.456 + 0.399
            seen: list[list] = []
            while not seen or seen[-1][0] < newest - 0.0005:
                message = json.loads(viewer.recv(timeout=5))
                peaks = message.get("peaks", {}).get("k_a", [])
                self.assertLessEqual(len(peaks), 2)
                seen += peaks
                if "k_a" in message["values"]:
                    seen.append([message["times"]["k_a"], message["values"]["k_a"]])
        self.assertTrue({500, -500} <= {value for _, value in seen})
        self.assertEqual(seen, sorted(seen, key=lambda sample: sample[0]))
        self.assertLess(len(seen), 400)

    def test_missing_frames_are_recorded(self) -> None:
        def gaps() -> list[tuple]:
            return self.query("SELECT session, first_seq, frames, after IS NULL FROM telemetry_gap WHERE device = '2000000021' ORDER BY session, first_seq")

        with self.device("2000000021", session="a") as device:
            for seq in (0, 1, 5):
                self.send(device, seq, {"g_a": seq})
            self.wait_for_ack(device, 5)
        with self.device("2000000021", session="a") as device:
            for seq in (4, 5, 6, 10):  # some are sent again, and then the device had to forget some
                self.send(device, seq, {"g_a": seq})
            self.wait_for_ack(device, 10)
        with self.device("2000000021", session="b") as device:  # the program started again
            self.send(device, 0, {})
            self.wait_for_ack(device, 0)
        with self.device("2000000021", session="c") as device:
            self.send(device, 3, {})
            self.wait_for_ack(device, 3)
        with self.device("2000000021") as device:  # an older device
            self.send(device, 7, {})
            self.wait_for_ack(device, 7)
        self.assertEqual(gaps(), [("a", 2, 3, False), ("a", 7, 3, False), ("c", 0, 3, True)])

    def test_samples_that_are_already_stored_do_not_stop_new_ones(self) -> None:
        with self.device("2000000015") as device:
            self.send(device, 0, {"r_a": 1, "r_b": "x"})
            self.wait_for_ack(device, 0)
        self.sql("SELECT compress_chunk(chunk, if_not_compressed => true) FROM show_chunks('sample') AS chunk")  # as after a day
        with self.device("2000000015") as device:
            self.send(device, 0, {"r_a": 2, "r_b": "y", "r_c": None})
            self.send(device, 1, {"r_a": 3})
            self.wait_for_ack(device, 1)
        stored = self.query("SELECT channel, value, text FROM sample WHERE channel LIKE 'r\\_%' ORDER BY channel, time")
        self.assertEqual(stored, [("r_a", 1, None), ("r_a", 3, None), ("r_b", None, "x"), ("r_c", None, None)])

    def test_live_values_continue_while_the_database_fails(self) -> None:
        with self.viewer("f_a") as viewer, self.device("2000000007") as device:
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

    def test_slow_history_does_not_stop_other_requests(self) -> None:
        with ThreadPoolExecutor(20) as pool, self.connect_database() as connection:
            connection.execute("BEGIN")
            connection.execute("LOCK TABLE sample")  # no history request can finish
            waiting = [pool.submit(self.http.get, "/channels/slow_a/history") for _ in range(20)]
            time.sleep(1)
            try:
                self.assertEqual(self.http.get("/nodes", params={"tree": "Devices"}, timeout=3).status_code, 200)
            finally:
                connection.execute("COMMIT")
            self.assertEqual({request.result().status_code for request in waiting}, {200})

    def test_health_shows_when_the_database_does_not_answer(self) -> None:
        with self.device("2000000016") as device, self.connect_database() as connection:
            connection.execute("BEGIN")
            connection.execute("LOCK TABLE sample")
            for seq in range(7):  # storing waits for the lock
                self.send(device, seq, {"stuck_a": seq})
                time.sleep(1)
            health = self.http.get("/health").json()
            self.assertEqual((health["status"], health["is_storing"]), ("degraded", False))
            connection.execute("COMMIT")
            self.wait_for_ack(device, 6)
        self.assertEqual(self.http.get("/health").json()["status"], "ok")

    def test_a_problem_with_the_tree_does_not_stop_samples(self) -> None:
        with self.device("2000000017") as device:  # more channels than PostgreSQL accepts parameters
            names = [f"w_{i:x}" for i in range(66_000)]
            self.send(device, 0, dict.fromkeys(names, 1))
            for seq in range(1, 60):
                self.send(device, seq, {})
                time.sleep(0.5)
                if self.query("SELECT 1 FROM sample WHERE channel = 'w_0'"):
                    break
            else:
                self.fail("The frame was not stored")
        self.sql("DELETE FROM node WHERE name LIKE 'w\\_%'")
        # Not possible through the API, but nothing in the database prevents it.
        self.sql("INSERT INTO node (id, name, type, content, created_at, updated_at) "
                 "VALUES (gen_random_uuid(), 'broken', 'COMMAND', '{\"key\": [1], \"devices\": null}', now(), now())")
        try:
            with self.device("1000000001") as device:
                device.send(json.dumps({"commands": {"c_beside_broken": {"type": "bool"}}}))
                self.send(device, 0, {"w_after": 1})
                self.wait_for_ack(device, 0)
        finally:
            self.sql("DELETE FROM node WHERE name = 'broken'")
        self.assertEqual(len(self.http.get("/channels/w_after/history").json()), 1)

    def test_values_that_would_make_a_channel_wrong_are_not_stored(self) -> None:
        def stored(channel: str) -> list:
            return [sample["value"] for sample in self.http.get(f"/channels/{channel}/history").json()]

        def send(device, seq: int, values: dict, **channels: str) -> str:
            channels = {name: {"type": type} for name, type in channels.items()}
            device.send(json.dumps({"seq": seq, "time": START + seq * 1000, "values": values, "channels": channels}))
            answer = json.loads(device.recv(timeout=5))
            if "error" in answer:
                self.wait_for_ack(device, seq)
            return answer.get("error", "")

        with self.device("2000000018") as first, self.device("2000000019") as second:
            self.assertEqual(send(first, 0, {"v_f": 1.5, "v_i": 1}, v_f="float", v_i="int"), "")
            error = send(first, 1, {"v_f": "OPEN", "v_i": 2**53 + 1, "v_ok": 1})
            self.assertIn("v_f: 'OPEN' is not a valid float", error)
            self.assertIn("v_i", error)
            self.assertEqual(send(first, 2, {"v_i": 1.5, "v_f": None}), "", "reported once")
            self.assertIn("2000000018", send(second, 3, {"v_f": 100, "v_second": 1}, v_f="str"))
        self.assertEqual((stored("v_f"), stored("v_i"), stored("v_ok"), stored("v_second")), ([None, 1.5], [1], [1], [1]))
        with self.device("2000000019") as second:  # hardware can be replaced
            self.assertEqual(send(second, 4, {"v_f": 100}), "")
        self.assertEqual(stored("v_f"), [100, None, 1.5])

    def test_two_folders_can_never_be_inside_each_other(self) -> None:
        root = next(n for n in self.http.get("/nodes", params={"tree": "Channels"}).json() if n["type"] == "ROOT")
        with ThreadPoolExecutor(2) as pool:
            for _ in range(30):
                a, b = (self.http.post("/nodes", json={"name": "m", "type": "GROUP", "parent_id": root["id"]}).json()["id"] for _ in "ab")
                moves = [pool.submit(self.http.patch, f"/nodes/{x}", json={"parent_id": y}) for x, y in ((a, b), (b, a))]
                self.assertEqual(sorted(move.result().status_code for move in moves), [200, 422])

    def test_changes_to_an_old_version_are_refused(self) -> None:
        root = next(n for n in self.http.get("/nodes", params={"tree": "Workspaces"}).json() if n["type"] == "ROOT")
        node = self.http.post("/nodes", json={"name": "s", "type": "SCHEMATIC", "parent_id": root["id"]}).json()
        self.assertEqual(self.http.post("/nodes", json={"name": "\0", "type": "GROUP", "parent_id": root["id"]}).status_code, 422)
        for name, status in [("first", 200), ("second", 409)]:
            change = {"name": name, "expected_updated_at": node["updated_at"]}
            self.assertEqual(self.http.patch(f"/nodes/{node['id']}", json=change).status_code, status)
        self.assertEqual(self.http.get(f"/nodes/{node['id']}").json()["name"], "first")

    def announce(self, device, **commands: str) -> None:
        device.send(json.dumps({"commands": {name: {"type": type} for name, type in commands.items()}}))
        self.send(device, 0, {})
        self.wait_for_ack(device, 0)  # both go through the same queue, so the commands are registered now

    def command(self, name: str, value) -> httpx.Response:
        return self.http.post(f"/commands/{name}", json={"value": value}, timeout=10)

    def test_a_command_ends_with_the_result_of_the_device(self) -> None:
        with self.viewer() as viewer, self.device("1000000001") as device, ThreadPoolExecutor() as pool:
            self.announce(device, c_lamp="bool")
            receive_until(viewer, lambda seen: seen["treeChanged"])
            nodes = self.http.get("/nodes", params={"tree": "Channels", "type": "COMMAND"}).json()
            node = next(node for node in nodes if node["name"] == "c_lamp")
            self.assertEqual(node["content"], {"key": "c_lamp", "type": "bool", "devices": ["1000000001"]})
            for priority, ok, error, outcome in [("normal", True, None, "succeeded"), ("critical", False, "stuck", "failed")]:
                content = node["content"] | {"priority": priority}
                self.http.patch(f"/nodes/{node['id']}", json={"content": content}).raise_for_status()
                self.announce(device, c_lamp="bool")  # connecting again must not reset it
                response = pool.submit(self.command, "c_lamp", True)
                sent = json.loads(device.recv(timeout=5))["command"]
                after = sent.pop("after")
                # The device announced its commands twice, with two messages each. The second time also after two answers.
                self.assertEqual(after["messages"], 4 if ok else 8)
                self.assertLess(after["ms"], 1000)
                self.assertEqual({**sent, "id": ""}, {"id": "", "name": "c_lamp", "value": True, "priority": priority, "start_within": 3})
                device.send(json.dumps({"result": {"id": "another", "ok": not ok}}))  # not the one that is waited for
                device.send(json.dumps({"result": {"id": sent["id"], "ok": ok, "error": error}}))
                problems = [{"device": "Device 1000000001", "text": error}] if error else []
                expected = {"id": sent["id"], "outcome": outcome, "devices": 1, "confirmed": int(ok), "problems": problems}
                self.assertEqual(response.result().json(), expected)
            records = [
                ("1000000001", True, "critical", "failed", "stuck", True),
                ("1000000001", True, "normal", "succeeded", None, True),
            ]
            self.wait_until(lambda: self.sent("c_lamp") == records)

            for wrong in (1, "true", 1.5, None):
                self.assertEqual(self.command("c_lamp", wrong).status_code, 422, wrong)
            self.assertEqual(self.command("c_missing", True).status_code, 404)
            self.http.patch(f"/nodes/{node['id']}", json={"archived": True}).raise_for_status()
            self.assertEqual(self.command("c_lamp", True).status_code, 404)
            with self.assertRaises(TimeoutError, msg="refused commands must not reach the device"):
                device.recv(timeout=0.3)

    def test_a_command_without_an_answer_is_unknown_and_never_sent_again(self) -> None:
        with ThreadPoolExecutor() as pool:
            with self.device("1000000001") as device:
                self.announce(device, c_lost="bool")
                response = pool.submit(self.command, "c_lost", True)
                self.assertIn("command", json.loads(device.recv(timeout=5)))
            self.assertEqual((response.result().status_code, response.result().json()["outcome"]), (200, "unknown"))
            offline = self.command("c_lost", True)
            self.assertEqual(offline.status_code, 409)
            self.assertIn("not connected", offline.json()["detail"])
            lost = ("1000000001", True, "normal", "unknown", "the connection was lost before it answered", False)
            refused = ("1000000001", True, "normal", "failed", "not connected", False)
            self.wait_until(lambda: self.sent("c_lost") == [refused, lost])

            with self.device("1000000001") as device:
                self.announce(device, c_lost="bool")  # fails when anything but the confirmation arrives
                response = pool.submit(self.command, "c_lost", False)
                late = json.loads(device.recv(timeout=5))["command"]
                self.assertFalse(late["value"])
                for seq in range(1, 8):  # the device is alive, but its handler hangs
                    self.send(device, seq, {})
                    time.sleep(0.8)
                self.assertEqual(response.result().json()["outcome"], "unknown")
                self.wait_until(lambda: self.sent("c_lost")[0] == ("1000000001", False, "normal", "unknown", "did not answer in time", False))
                for ok in (True, False):  # too late for whoever sent it, but the first answer is still recorded
                    device.send(json.dumps({"result": {"id": late["id"], "ok": ok}}))
                self.send(device, 8, {})
                self.wait_for_ack(device, 8)
                self.wait_until(lambda: self.sent("c_lost")[0] == ("1000000001", False, "normal", "succeeded", None, True))

    def test_commands_work_while_the_database_fails(self) -> None:
        with self.device("1000000001") as device, ThreadPoolExecutor() as pool:
            self.announce(device, c_urgent="bool")
            self.sql("ALTER TABLE node RENAME TO node_away")
            self.sql("ALTER TABLE command_log RENAME TO command_log_away")
            try:
                response = pool.submit(self.command, "c_urgent", True)
                id = json.loads(device.recv(timeout=5))["command"]["id"]
                device.send(json.dumps({"result": {"id": id, "ok": True}}))
                self.assertEqual(response.result().json()["outcome"], "succeeded")
            finally:
                self.sql("ALTER TABLE command_log_away RENAME TO command_log")
                self.sql("ALTER TABLE node_away RENAME TO node")
            self.wait_until(lambda: self.sent("c_urgent") == [("1000000001", True, "normal", "succeeded", None, True)])
            self.assertEqual(self.query("SELECT sender FROM command_log WHERE key = 'c_urgent'"), [("tester",)])

    def test_commands_follow_changes_of_the_tree(self) -> None:
        with self.device("1000000001") as device:
            self.announce(device, c_moved="bool")
            root = next(n for n in self.http.get("/nodes", params={"tree": "Channels"}).json() if n["type"] == "ROOT")
            folder = self.http.post("/nodes", json={"name": "Old", "type": "GROUP", "parent_id": root["id"]}).raise_for_status().json()
            node = next(n for n in self.http.get("/nodes", params={"type": "COMMAND"}).json() if n["name"] == "c_moved")
            self.http.patch(f"/nodes/{node['id']}", json={"parent_id": folder["id"]}).raise_for_status()
            self.assertEqual(self.command("c_moved", 1).status_code, 422)  # it exists, but takes another type
            self.http.patch(f"/nodes/{folder['id']}", json={"archived": True}).raise_for_status()
            self.assertEqual(self.command("c_moved", 1).status_code, 404)
            self.http.patch(f"/nodes/{folder['id']}", json={"archived": False}).raise_for_status()
            self.sql(f"UPDATE node SET content = content || '{{\"devices\": [[\"1\"]]}}' WHERE id = '{node['id']}'")  # must only break itself
            self.http.patch(f"/nodes/{node['id']}", json={"content": node["content"] | {"description": "Moved"}}).raise_for_status()
            self.assertEqual(self.command("c_moved", 1).status_code, 404)
            self.sql(f"UPDATE node SET content = content || '{{\"devices\": [\"1000000001\"]}}' WHERE id = '{node['id']}'")
            self.http.patch(f"/nodes/{node['id']}", json={"content": node["content"]}).raise_for_status()
            self.assertEqual(self.command("c_moved", 1).status_code, 422)

    def test_the_clock_of_a_device_is_measured(self) -> None:
        def offsets() -> list[float]:
            return [ms for ms, in self.query("SELECT offset_ms FROM clock_offset WHERE device = '2000000022' ORDER BY measured_at")]

        with self.device("2000000022", live_from=1) as device:
            self.send(device, 0, {})  # measured while offline, so it says nothing about the clock
            for seq, delay_ms in enumerate([400, 0, 250], start=1):  # the frame with the least delay counts
                self.send(device, seq, {}, time_ns=time.time_ns() + (3000 - delay_ms) * 10**6)
            self.wait_for_ack(device, 3)
        self.wait_until(offsets)
        self.assertEqual(len(offsets()), 1)
        self.assertAlmostEqual(offsets()[0], 3000, delta=100)

    def test_a_new_device_takes_commands_without_setup(self) -> None:
        with self.device("2000000008") as device, ThreadPoolExecutor() as pool:
            self.announce(device, c_valve="bool")
            response = pool.submit(self.command, "c_valve", True)
            command = json.loads(device.recv(timeout=5))["command"]
            device.send(json.dumps({"result": {"id": command["id"], "ok": True, "error": None}}))
            self.assertEqual(response.result().json()["outcome"], "succeeded")

    def test_a_device_takes_over_a_command_that_was_made_by_hand(self) -> None:
        self.assertEqual(self.command("c_missing", True).status_code, 404)
        root = next(n for n in self.http.get("/nodes", params={"tree": "Channels"}).json() if n["type"] == "ROOT")
        by_hand = {"name": "c_manual", "type": "COMMAND", "parent_id": root["id"], "content": {"key": "c_manual", "type": "bool"}}
        self.http.post("/nodes", json=by_hand).raise_for_status()
        self.assertEqual(self.command("c_manual", True).status_code, 409)
        with self.device("1000000001") as device:  # a device that has the command takes it over where it is
            self.announce(device, c_manual="bool")
        nodes = [n for n in self.http.get("/nodes", params={"tree": "Channels"}).json() if n["name"] == "c_manual"]
        self.assertEqual([(n["parent_id"], n["content"]["devices"]) for n in nodes], [(root["id"], ["1000000001"])])

    def test_every_device_that_has_a_command_gets_it(self) -> None:
        def answer(device, ok: bool = True) -> dict:
            command = json.loads(device.recv(timeout=5))["command"]
            device.send(json.dumps({"result": {"id": command["id"], "ok": ok, "error": None if ok else "stuck"}}))
            del command["after"]  # different for each device
            return command

        def devices() -> list[str]:
            nodes = self.http.get("/nodes", params={"type": "COMMAND"}).json()
            return next(node["content"]["devices"] for node in nodes if node["name"] == "c_abort")

        with ThreadPoolExecutor() as pool, self.device("1000000001") as first:
            self.announce(first, c_abort="bool")
            with self.device("1000000002") as second:
                self.announce(second, c_abort="bool")
                self.assertEqual(devices(), ["1000000001", "1000000002"])
                # A user saves what they read before the second device registered.
                node = next(n for n in self.http.get("/nodes", params={"type": "COMMAND"}).json() if n["name"] == "c_abort")
                old = {"content": node["content"] | {"devices": ["1000000001"], "description": "Stops everything"}}
                self.http.patch(f"/nodes/{node['id']}", json=old).raise_for_status()
                self.assertEqual(devices(), ["1000000001", "1000000002"])
                for ok, outcome in [(True, "succeeded"), (False, "failed")]:
                    response = pool.submit(self.command, "c_abort", True)
                    self.assertEqual(answer(first), answer(second, ok))
                    result = response.result().json()
                    self.assertEqual((result["outcome"], result["devices"], result["confirmed"]), (outcome, 2, 1 + ok))

            response = pool.submit(self.command, "c_abort", True)
            answer(first)  # a device that is offline does not stop the others, but is reported
            result = response.result().json()
            self.assertEqual((result["outcome"], result["devices"], result["confirmed"]), ("failed", 2, 1))
            self.assertEqual(result["problems"], [{"device": "Device 1000000002", "text": "not connected"}])

            with self.device("1000000002") as second:
                self.announce(second, c_other="bool")  # its code changed
                self.assertEqual(devices(), ["1000000001"])
            response = pool.submit(self.command, "c_abort", True)
            answer(first)
            result = response.result().json()
            self.assertEqual((result["outcome"], result["devices"], result["problems"]), ("succeeded", 1, []))

    def test_channels_get_their_type_from_the_device(self) -> None:
        def types() -> dict:
            nodes = self.http.get("/nodes", params={"tree": "Channels"}).json()
            return {n["name"]: n["content"].get("type") for n in nodes if n["name"].startswith("y_")}

        root = next(n for n in self.http.get("/nodes", params={"tree": "Channels"}).json() if n["type"] == "ROOT")
        for name in ("y_guess", "y_wrong"):
            node = {"name": name, "type": "DATA", "parent_id": root["id"], "content": {"key": name, "type": "str"}}
            self.http.post("/nodes", json=node).raise_for_status()
        with self.device("2000000009") as device:
            self.send(device, 0, {"y_num": 1, "y_flag": True, "y_text": "a", "y_late": None, "y_guess": 1})
            self.wait_for_ack(device, 0)
            guessed = {"y_num": "float", "y_flag": "bool", "y_text": "str", "y_late": None, "y_guess": "str", "y_wrong": "str"}
            self.assertEqual(types(), guessed)
            channels = {"y_num": {"type": "int"}, "y_wrong": {"unit": "V", "type": "float"}}
            device.send(json.dumps({"seq": 1, "time": START, "values": {"y_late": False}, "channels": channels}))
            self.wait_for_ack(device, 1)
        self.assertEqual(types(), guessed | {"y_num": "int", "y_wrong": "float", "y_late": "bool"})

    def wait_for_event(self, viewer, is_expected, seconds: float = 10) -> dict:
        """The first event that is as expected. Viewers get all of them when they connect, and again after each change."""
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            for event in json.loads(viewer.recv(timeout=5)).get("events", []):
                if is_expected(event):
                    return event
        raise AssertionError("There was no such event")

    def test_a_missing_device_is_an_alert_until_it_is_back(self) -> None:
        name = "Device 2000000012"
        lost = f"{name} is not connected"
        with self.device("2000000024"):  # never sends anything, so it is not in the tree and nobody could archive it
            pass
        with self.viewer() as viewer:
            with self.device("2000000012", session="a") as device:
                self.send(device, 0, {"e_a": 1})
                self.wait_for_ack(device, 0)
                connected = self.wait_for_event(viewer, lambda event: event["text"] == f"{name} connected")
                self.assertEqual((connected["level"], connected["system"]), ("info", "Praxis"))
                self.assertEqual(connected["device"], "2000000012")
                self.assertEqual(connected["start"], connected["end"])
            alert = self.wait_for_event(viewer, lambda event: event["text"] == lost)
            self.assertEqual((alert["level"], alert["end"]), ("critical", None))

            with self.device("2000000012", session="b"), self.device("2000000012", session="c") as newer:
                ended = self.wait_for_event(viewer, lambda event: event["id"] == alert["id"] and event["end"])
                self.assertGreater(ended["end"], ended["start"])
                self.send(newer, 0, {"e_a": 2})
                self.wait_for_ack(newer, 0)

            # Archiving the device means that nobody misses it anymore.
            again = self.wait_for_event(viewer, lambda event: event["text"] == lost and event["end"] is None)
            node = next(n for n in self.http.get("/nodes", params={"tree": "Devices"}).json() if n["name"] == name)
            self.http.patch(f"/nodes/{node['id']}", json={"archived": True}).raise_for_status()
            self.wait_for_event(viewer, lambda event: event["id"] == again["id"] and event["end"])
        stored = f"SELECT level, ended_at IS NOT NULL FROM event WHERE text = '{lost}'"
        self.wait_until(lambda: self.query(stored) == [("critical", True)] * 2)
        self.assertEqual(self.query("SELECT text FROM event WHERE key = 'connection:2000000024'"), [])

    def test_devices_send_events_as_channels(self) -> None:
        def define(level: str = "critical", text: str = "Too hot") -> dict:
            return {"type": "bool", "event": {"system": "Propulsion", "level": level, "text": text}}

        def frame(device, seq: int, values: dict, channels: dict | None = None) -> None:
            time_ns = START + seq * 10**9
            device.send(json.dumps({"seq": seq, "time": time_ns, "values": values, "channels": channels or {}}))
            self.wait_for_ack(device, seq)

        def stored(key: str) -> list[tuple]:
            return self.query(f"SELECT system, level, ended_at IS NOT NULL FROM event WHERE key = '{key}' ORDER BY started_at")

        with self.viewer() as viewer, self.device("2000000014", session="a") as hot, self.device("2000000015", session="a") as cold:
            frame(hot, 0, {"x_hot": True}, {"x_hot": define()})
            alert = self.wait_for_event(viewer, lambda event: event["text"] == "Too hot")
            self.assertEqual((alert["system"], alert["level"], alert["end"]), ("Propulsion", "critical", None))
            self.assertEqual(alert["device"], "2000000014")
            frame(cold, 0, {"x_cold": True}, {"x_cold": define("warning", "Too cold")})  # another device, in the same system
            self.assertEqual(self.wait_for_event(viewer, lambda event: event["text"] == "Too cold")["system"], "Propulsion")
            frame(hot, 1, {"x_hot": None})  # not a valid reading, so nobody knows
            frame(hot, 2, {"x_hot": True})
            frame(hot, 3, {"x_hot": False})
            self.wait_for_event(viewer, lambda event: event["id"] == alert["id"] and event["end"])
            self.assertEqual(stored("x_hot"), [("Propulsion", "critical", True)])
            device_error = {"seq": 4, "time": START, "values": {}, "channels": {"x_bad": define() | {"type": "float"}}}
            hot.send(json.dumps(device_error))
            self.assertIn("error", json.loads(hot.recv(timeout=5)))
        self.assertEqual([s["value"] for s in self.http.get("/channels/x_hot/history").json()], [0, 1, None, 1])

        # What happened offline counts, but a frame that is sent again does not count twice.
        with self.device("2000000014", live_from=6, session="a") as device:
            frame(device, 2, {"x_hot": True})
            frame(device, 3, {"x_hot": False})
            frame(device, 4, {"x_hot": True})
            frame(device, 5, {"x_hot": False})
        self.wait_until(lambda: stored("x_hot") == [("Propulsion", "critical", True)] * 2)
        lasted = self.query("SELECT extract(epoch FROM ended_at - started_at)::int FROM event WHERE key = 'x_hot' ORDER BY started_at")
        self.assertEqual(lasted[0], (1,))  # by the clock of the device, which is in the past here

        # Archiving the channel ends its event, and the system disappears with its last event.
        with self.viewer() as viewer:
            self.assertEqual(json.loads(viewer.recv(timeout=5))["systems"], ["Propulsion"])
            nodes = self.http.get("/nodes", params={"tree": "Channels"}).json()
            changes = [{"id": node["id"], "archived": True} for node in nodes if node["name"] in ("x_hot", "x_cold")]
            self.http.patch("/nodes", json=changes).raise_for_status()
            deadline = time.monotonic() + 8
            while json.loads(viewer.recv(timeout=5)).get("systems") != []:
                self.assertLess(time.monotonic(), deadline)
        self.wait_until(lambda: stored("x_cold") == [("Propulsion", "warning", True)])

    def test_lost_data_and_a_wrong_clock_are_events(self) -> None:
        with self.viewer() as viewer, self.device("2000000023", session="a") as device:
            device.send(json.dumps({"seq": 2, "time": START, "values": {"w_a": 1}, "channels": {"w_a": {"type": "float"}}}))
            missing = self.wait_for_event(viewer, lambda event: event["text"] == "2 frames of Device 2000000023 did not arrive")
            self.assertEqual(missing["level"], "warning")
            self.send(device, 3, {"w_a": "text"})
            self.wait_for_event(viewer, lambda event: "sent values that are not stored: w_a" in event["text"])
            with self.connect_database() as connection:
                connection.execute("BEGIN")
                connection.execute("LOCK TABLE sample")  # so that the next frames are stored together
                for seq in range(4, 24, 2):
                    self.send(device, seq, {"w_a": 1})
                time.sleep(0.5)
                connection.execute("COMMIT")
            while "error" not in json.loads(device.recv(timeout=5)):
                pass  # the answer about "text" from above
            self.wait_for_ack(device, 22)
            gaps = self.query("SELECT count(*) FROM telemetry_gap WHERE device = '2000000023'")
            self.assertEqual(gaps, [(10,)])  # the first two frames, and nine in between
            self.wait_until(lambda: self.query("SELECT count(*) FROM event WHERE text LIKE '%of Device 2000000023 did not arrive'")[0][0] > 1)
            events = self.query("SELECT count(*) FROM event WHERE text LIKE '%of Device 2000000023 did not arrive'")
            self.assertLessEqual(events[0][0], 3, "one for each device and batch, and not for each gap")
        with self.viewer() as viewer:  # the clock is only measured when the connection ends or after 5 seconds
            self.wait_for_event(viewer, lambda event: event["text"] == "The clock of Device 2000000023 is off by more than 1 second")

    def test_a_silent_device_is_disconnected(self) -> None:
        with self.device("2000000010") as device:
            self.send(device, 0, {"q_a": 1})
            with self.assertRaises(ConnectionClosed):
                while True:
                    device.recv(timeout=7)


if __name__ == "__main__":
    unittest.main()
