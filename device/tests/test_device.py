import json
import logging
import subprocess
import sys
import threading
import time
import unittest
from contextlib import suppress
from http import HTTPStatus
from tempfile import TemporaryDirectory
from unittest.mock import patch

from websockets.exceptions import ConnectionClosed
from websockets.sync.server import ServerConnection, serve

from praxis_device import Device
from praxis_device.device import _stamp
from praxis_device.rules import MAX_FRAME_CHARS

NOWHERE = "ws://127.0.0.1:9"


def waiting_from(device: Device) -> int:
    with device._changed:
        return device._oldest()


def frames(device: Device) -> list[dict]:
    found: list[dict] = []
    with device._changed:
        while frame := device._buffer.next_after(found[-1]["seq"] if found else -1):
            found.append(json.loads(frame[1]))
    return found


class DeviceTests(unittest.TestCase):
    def test_everything_arrives_in_order_after_a_lost_connection(self) -> None:
        stored: dict[int, dict] = {}
        live_from: list[str] = []
        sessions: list[str] = []
        keys: list[str | None] = []

        def api(socket: ServerConnection) -> None:
            keys.append(socket.request.headers.get("Authorization"))
            live_from.append(socket.request.path.split("live_from=")[1])
            sessions.append(socket.request.path.split("session=")[1].split("&")[0])
            with suppress(ConnectionClosed):
                for message in socket:
                    frame = json.loads(message)
                    if len(live_from) == 1 and frame["seq"] == 3:
                        return
                    stored[frame["seq"]] = frame
                    socket.send(json.dumps({"ack": frame["seq"]}))

        with serve(api, "127.0.0.1", 0) as server:
            device = Device(2000000001, f"ws://127.0.0.1:{server.socket.getsockname()[1]}", api_key="praxis_1")
            self.addCleanup(device.close, timeout=0)
            device.create_channel("a", unit="%", data_type=float)
            device.create_channel("b", data_type=str)
            for i in range(10):
                device.push({"a": float(i), "b": "OPEN"})
            threading.Thread(target=server.serve_forever, daemon=True).start()
            deadline = time.monotonic() + 10
            while (9 not in stored or waiting_from(device) <= 9) and time.monotonic() < deadline:
                time.sleep(0.01)
            server.shutdown()

        self.assertEqual([stored[i]["values"] for i in range(10)], [{"a": float(i), "b": "OPEN"} for i in range(10)])
        self.assertEqual([stored[i]["channels"] for i in range(2)], [{"a": {"unit": "%", "type": "float"}, "b": {"unit": "", "type": "str"}}, {}])
        self.assertGreaterEqual(int(live_from[1]), 10)
        self.assertEqual(len(set(sessions)), 1, "connecting again is not a new start")
        self.assertEqual(set(keys), {"Bearer praxis_1"})
        self.assertGreater(waiting_from(device), 9, "values that are stored should be forgotten")

    def test_every_push_has_a_microsecond_of_its_own(self) -> None:
        device = Device(2000000001, NOWHERE)
        logging.disable()
        self.addCleanup(logging.disable, logging.NOTSET)
        with patch("time.time_ns", side_effect=[5_000_000_100, 5_000_000_900, 5_000_000_950, 1_000_000_000]):
            for _ in range(4):
                device.push({})
        times = [frame["time"] for frame in frames(device)]
        self.assertEqual(times, [5_000_000_100, 5_000_001_100, 5_000_002_100, 1_000_000_000])

    def test_a_timestamp_of_the_hardware_is_never_changed(self) -> None:
        device = Device(2000000001, NOWHERE)
        for name in ("a", "b"):
            device.create_channel(name)
        start = 1_767_225_600_000_000_000
        with patch("time.time_ns", return_value=start + 5_000_000_000):
            device.push({"a": 1.0}, timestamp_ns=start)
            device.push({"a": 2.0}, timestamp_ns=start + 1_000_000)
            device.push({"b": 1.0}, timestamp_ns=start)
            device.push({"a": 3.0})
        times = [frame["time"] - start for frame in frames(device)]
        self.assertEqual(times, [0, 1_000_000, 0, 5_000_000_000])

        for wrong in (time.time(), True, "1767225600000000000"):
            with self.assertRaises(TypeError, msg=wrong):
                device.push({"a": 4.0}, timestamp_ns=wrong)
        for wrong in (start // 10**9, start // 10**6, start // 1000, 3600 * 10**9, -1, 2**63):
            with self.assertRaises(ValueError, msg=wrong):
                device.push({"a": 4.0}, timestamp_ns=wrong)
        self.assertEqual(len(frames(device)), 4)

    def test_only_accepts_channels_that_exist_with_the_right_type(self) -> None:
        device = Device(2000000001, NOWHERE)
        with self.assertRaises(ValueError):
            Device("test", NOWHERE)
        with self.assertRaises(ValueError):
            device.create_channel("not a name")
        with self.assertRaises(ValueError):
            device.create_channel("l", data_type=list)
        for name, kind in [("f", float), ("i", int), ("b", bool), ("s", str)]:
            device.create_channel(name, data_type=kind)
        for values in ({"unknown": 1.0},):
            with self.assertRaises(ValueError):
                device.push(values)
        for invalid in ("x" * 1025, "\x00"):
            with self.assertRaises(ValueError):
                device.push({"s": invalid})
            with self.assertRaises(ValueError):
                device.create_channel("u", unit=invalid)
        for wrong in ({"f": "1"}, {"f": True}, {"i": 1.5}, {"i": True}, {"b": 1}, {"s": 1}):
            with self.assertRaises(TypeError, msg=wrong):
                device.push(wrong)
        for invalid in ({"i": 2**53}, {"s": "\ud800"}):
            with self.assertRaises(ValueError, msg=invalid):
                device.push(invalid)
        device.push({"f": 1, "i": 2, "b": True, "s": "x"})
        device.push({"f": float("nan"), "i": None})
        self.assertEqual([frame["values"] for frame in frames(device)], [{"f": 1, "i": 2, "b": True, "s": "x"}, {"f": None, "i": None}])

    def test_an_event_is_a_bool_channel(self) -> None:
        device = Device(2000000001, NOWHERE)
        device.create_event("hot", system="Propulsion", level="critical", text="Too hot")
        device.push({"hot": True})
        frame = frames(device)[0]
        definition = {"type": "bool", "event": {"system": "Propulsion", "level": "critical", "text": "Too hot"}}
        self.assertEqual((frame["channels"], frame["values"]), ({"hot": definition}, {"hot": True}))
        with self.assertRaises(TypeError):
            device.push({"hot": 1.0})
        for wrong in ({"level": "error"}, {"system": ""}, {"system": "x" * 33}, {"text": ""}, {"text": "x" * 201}):
            with self.assertRaises(ValueError):
                device.create_event("cold", **{"system": "Propulsion", "text": "Too cold"} | wrong)

    def test_a_push_that_is_too_big_for_the_api_is_split(self) -> None:
        device = Device(2000000001, NOWHERE)
        values = {f"text_{i}": "x" * 1000 for i in range(2500)}
        for name in values:
            device.create_channel(name, data_type=str)
        device.push(values)
        parts = frames(device)
        self.assertTrue(all(len(json.dumps(part)) <= 1_000_000 for part in parts))
        self.assertEqual([part["seq"] for part in parts], list(range(len(parts))))
        self.assertEqual(len({part["time"] for part in parts}), 1)
        self.assertEqual({name: value for part in parts for name, value in part["values"].items()}, values)
        self.assertEqual({name for part in parts for name in part["channels"]}, set(values))

    def test_a_frame_says_when_it_was_sent_unless_it_gets_too_big(self) -> None:
        with patch("time.time_ns", return_value=5):
            self.assertEqual(json.loads(_stamp('{"seq": 1, "values": {}}')), {"seq": 1, "values": {}, "sent": 5})
            biggest = '{"text": "' + "x" * (MAX_FRAME_CHARS - 12) + '"}'
            self.assertEqual(len(biggest), MAX_FRAME_CHARS)
            self.assertEqual(_stamp(biggest), biggest)

    def test_a_batch_keeps_the_time_of_every_reading(self) -> None:
        device = Device(2000000001, NOWHERE)
        device.create_channel("p")
        device.create_channel("open", data_type=bool)
        start = 1_767_225_600_000_000_000
        device.push_batch({"p": [], "open": []}, timestamps_ns=[])
        device.push_batch({"p": [1.5, float("nan")], "open": [True, False]}, timestamps_ns=[start, start + 1000])
        device.push_batch({"p": [2.0]}, timestamps_ns=[start + 2000])
        first, second = frames(device)
        self.assertEqual((first["times"], first["columns"]), ([start, start + 1000], {"p": [1.5, None], "open": [True, False]}))
        self.assertEqual((set(first["channels"]), second["time"], second["values"], second["channels"]), ({"p", "open"}, start + 2000, {"p": 2.0}, {}))

        for wrong in ([start, start + 999], [start + 1000, start], [start], [start, start + 1000, start + 2000], [1, 2]):
            with self.assertRaises(ValueError, msg=wrong):
                device.push_batch({"p": [1.0, 2.0]}, timestamps_ns=wrong)
        with self.assertRaises(TypeError):
            device.push_batch({"p": [1.0, "2"]}, timestamps_ns=[start, start + 1000])

        count = 100_000
        device.push_batch({"p": [i / 7 for i in range(count)]}, timestamps_ns=range(start, start + count * 10_000, 10_000))
        parts = frames(device)[2:]
        self.assertGreater(len(parts), 1)
        self.assertTrue(all(len(json.dumps(part)) <= 1_000_000 for part in parts))
        self.assertEqual([time_ns for part in parts for time_ns in part["times"]], list(range(start, start + count * 10_000, 10_000)))
        self.assertEqual([value for part in parts for value in part["columns"]["p"]], [i / 7 for i in range(count)])

    def test_a_batch_spanning_more_than_a_week_keeps_every_reading(self) -> None:
        device = Device(2000000001, NOWHERE)
        device.create_channel("pressure")
        start = 1_767_225_600_000_000_000
        week = 7 * 86_400 * 10**9
        times = [start, start + week, start + week + 1000, start + 2 * week]
        device.push_batch({"pressure": [1, 2, 3, 4]}, timestamps_ns=times)
        first, second = frames(device)
        self.assertEqual((first["seq"], first["times"], first["columns"]["pressure"]), (0, times[:2], [1, 2]))
        self.assertEqual((second["seq"], second["times"], second["columns"]["pressure"]), (1, times[2:], [3, 4]))
        self.assertIn("pressure", first["channels"])
        self.assertEqual(second["channels"], {})

    def test_a_full_buffer_loses_the_oldest(self) -> None:
        with patch("praxis_device.buffer.MAX_MEMORY_BYTES", 50_000):
            device = Device(2000000001, NOWHERE)
        device.create_channel("a")
        with self.assertLogs("praxis_device.buffer", "ERROR"):
            for i in range(2000):
                device.push({"a": i})
        kept = [frame["seq"] for frame in frames(device)]
        self.assertGreater(len(kept), 100)
        self.assertEqual(kept, list(range(2000 - len(kept), 2000)))

    def test_a_buffer_folder_keeps_values_after_a_crash(self) -> None:
        connections: list[tuple[str, list[dict]]] = []

        def api(socket: ServerConnection) -> None:
            received: list[dict] = []
            connections.append((socket.request.path.split("?")[1], received))
            with suppress(ConnectionClosed):
                for message in socket:
                    received.append(json.loads(message))
                    socket.send(json.dumps({"ack": received[-1]["seq"]}))

        crash = """
import os, sys
from praxis_device import Device
device = Device(2000000001, "ws://127.0.0.1:9", buffer_folder=sys.argv[1])
device.create_channel("a", data_type=int)
for i in range(100):
    device.push({"a": i})
print(device._buffer.session)
sys.stdout.flush()
os._exit(1)
"""
        with TemporaryDirectory() as folder, serve(api, "127.0.0.1", 0) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            url = f"ws://127.0.0.1:{server.socket.getsockname()[1]}"
            crashed = subprocess.run([sys.executable, "-c", crash, folder], stdout=subprocess.PIPE, text=True, timeout=30, check=False).stdout.strip()
            with Device(2000000001, url, buffer_folder=folder) as device:
                device.create_channel("a", data_type=int)
                device.push({"a": 100})
                with self.assertRaisesRegex(RuntimeError, "another program"):
                    Device(2000000001, url, buffer_folder=folder)
            with Device(2000000001, url, buffer_folder=folder) as device:
                device.create_channel("a", data_type=int)
                device.push({"a": 0})
            server.shutdown()

        (first, resent), (second, fresh) = connections
        self.assertTrue(first.startswith(f"session={crashed}&live_from=10"), first)
        self.assertEqual([frame["values"] for frame in resent if frame["values"]], [{"a": i} for i in range(101)])
        self.assertEqual([frame["seq"] for frame in resent], list(range(len(resent))))
        self.assertNotIn(crashed, second, "a start without waiting values is a new session")
        self.assertEqual((fresh[0]["seq"], fresh[0]["values"]), (0, {"a": 0}))

    def test_a_broken_disk_does_not_stop_the_device(self) -> None:
        with TemporaryDirectory() as folder:
            device = Device(2000000001, NOWHERE, buffer_folder=folder)
            device.create_channel("a")
            device.push({"a": 1.0})
            with device._changed:
                device._buffer._database.execute("PRAGMA query_only = ON")
            with self.assertLogs("praxis_device.buffer", "ERROR"):
                device.push({"a": 2.0})
            device.push({"a": 3.0})
            self.assertEqual([(frame["seq"], frame["values"]) for frame in frames(device)], [(1, {"a": 2.0}), (2, {"a": 3.0})])
            device.close(timeout=0)

    def test_the_program_can_see_whether_it_is_connected(self) -> None:
        def api(socket: ServerConnection) -> None:
            socket.send(json.dumps({"error": "a: 'x' is not a valid float"}))
            with suppress(ConnectionClosed):
                for _ in socket:
                    pass

        def check(connection: ServerConnection, request):
            if request.headers.get("Authorization") != "Bearer right":
                return connection.respond(HTTPStatus.UNAUTHORIZED, "")

        with serve(api, "127.0.0.1", 0, process_request=check) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            url = f"ws://127.0.0.1:{server.socket.getsockname()[1]}"
            refused = Device(2000000001, url, api_key="wrong")
            with self.assertRaisesRegex(ConnectionError, "API key"):
                refused.wait_until_connected(timeout=1)
            self.assertFalse(refused.is_connected)
            accepted = Device(2000000001, url, api_key="right")
            accepted.wait_until_connected()
            self.assertTrue(accepted.is_connected)
            deadline = time.monotonic() + 5
            while accepted.last_error is None and time.monotonic() < deadline:
                time.sleep(0.01)
            self.assertEqual(accepted.last_error, "a: 'x' is not a valid float")
            for device in (refused, accepted):
                device.close(timeout=0)
                self.assertFalse(device.is_connected)
            server.shutdown()

    def test_commands_run_beside_the_connection_and_never_after_it(self) -> None:
        connections: list[ServerConnection] = []
        inbox: list[tuple[int, dict]] = []

        def api(socket: ServerConnection) -> None:
            connections.append(socket)
            number = len(connections)
            with suppress(ConnectionClosed):
                for message in socket:
                    inbox.append((number, json.loads(message)))
                    if "seq" in inbox[-1][1]:
                        socket.send(json.dumps({"ack": inbox[-1][1]["seq"]}))

        def wait_for(is_done) -> None:
            deadline = time.monotonic() + 10
            while not is_done():
                self.assertLess(time.monotonic(), deadline, inbox)
                time.sleep(0.01)

        def results(number: int) -> list[dict]:
            return [message["result"] for n, message in inbox if n == number and "result" in message]

        def send(id: str, name: str, value) -> None:
            after = {"messages": sum(number == len(connections) for number, _ in inbox), "ms": 0}
            command = {"id": id, "name": name, "value": value, "priority": "normal", "start_within": 10, "after": after}
            connections[-1].send(json.dumps({"command": command}))

        called: list = []
        release = threading.Event()

        def lamp(on: bool) -> None:
            called.append(on)
            if not on:
                release.wait(10)

        def broken(_: float) -> None:
            raise RuntimeError("no power")

        with serve(api, "127.0.0.1", 0) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            url = f"ws://127.0.0.1:{server.socket.getsockname()[1]}"
            device = Device(2000000001, url, on_connection_lost=lambda: called.append("safe"))
            self.addCleanup(device.close, timeout=0)
            device.create_channel("state", data_type=bool)
            device.create_command("lamp", data_type=bool, handler=lamp)
            device.create_command("broken", data_type=float, handler=broken)
            for name in ("lamp", "state", "not a name"):
                with self.assertRaises(ValueError):
                    device.create_command(name, data_type=bool, handler=lamp)
            for name in ("lamp", "state"):
                with self.assertRaises(ValueError):
                    device.create_channel(name)
                with self.assertRaises(ValueError):
                    device.create_event(name, system="Power", text="Lamp is on")

            announcement = {"commands": {"lamp": {"type": "bool"}, "broken": {"type": "float"}}}
            wait_for(lambda: (1, announcement) in inbox)
            send("1", "lamp", True)
            send("2", "lamp", 1)
            send("3", "broken", 1)
            send("4", "missing", True)
            wait_for(lambda: len(results(1)) == 4)
            self.assertEqual([(r["id"], r["ok"]) for r in results(1)], [("1", True), ("2", False), ("3", False), ("4", False)])
            self.assertEqual(results(1)[2]["error"], "no power")

            send("5", "lamp", False)
            send("6", "lamp", True)
            wait_for(lambda: called == [True, False])
            before = len(inbox)
            device.push({"state": True})
            wait_for(lambda: any(message.get("values") == {"state": True} for _, message in inbox[before:]))
            wait_for(lambda: len(device._waiting) == 1)
            connections[0].close()
            wait_for(lambda: (2, announcement) in inbox)
            self.assertEqual(next(message for n, message in inbox if n == 2), announcement)
            release.set()
            send("7", "lamp", True)
            wait_for(lambda: results(2))
            server.shutdown()

        self.assertEqual([r["id"] for r in results(2)], ["7"], "results of a lost connection are not sent later")
        self.assertEqual(called[:5], [True, False, "safe", "safe", True], "a command that ends too late is made safe again, and one that waited never runs")

    def test_a_lost_connection_is_handled_before_the_next_one(self) -> None:
        events: list[str] = []
        done = threading.Event()

        def api(socket: ServerConnection) -> None:
            events.append("connected")
            if events.count("connected") == 3:
                done.set()
            socket.recv(timeout=5)

        def make_safe() -> None:
            events.append("lost")
            time.sleep(0.2)
            events.append("safe")
            raise RuntimeError("must not stop the device from connecting again")

        with patch("praxis_device.device.RETRY_SECONDS", 0.05), serve(api, "127.0.0.1", 0) as server:
            url = f"ws://127.0.0.1:{server.socket.getsockname()[1]}"
            Device(2000000001, NOWHERE, on_connection_lost=lambda: events.append("never connected"))
            device = Device(2000000001, url, on_connection_lost=make_safe)
            self.addCleanup(device.close, timeout=0)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            self.assertTrue(done.wait(10), events)
            self.assertEqual(events[:7], ["connected", "lost", "safe", "connected", "lost", "safe", "connected"])
            server.shutdown()

    def test_critical_commands_do_not_wait_and_late_ones_never_run(self) -> None:
        inbox: list[dict] = []
        arrived: list[float] = []
        sockets: list[ServerConnection] = []

        def api(socket: ServerConnection) -> None:
            sockets.append(socket)
            with suppress(ConnectionClosed):
                for message in socket:
                    arrived.append(time.monotonic())
                    inbox.append(json.loads(message))

        def wait_for(is_done) -> None:
            deadline = time.monotonic() + 5
            while not is_done():
                self.assertLess(time.monotonic(), deadline, inbox)
                time.sleep(0.01)

        def results() -> dict:
            return {m["result"]["id"]: m["result"]["ok"] for m in inbox if "result" in m}

        def send(value: str, priority: str, start_within: float = 10, delay: float = 0) -> None:
            command = {"id": value, "name": "run", "value": value, "priority": priority, "start_within": start_within}
            messages = len(arrived)
            command["after"] = {"messages": messages, "ms": int((time.monotonic() - arrived[messages - 1]) * 1000)}
            time.sleep(delay)
            sockets[0].send(json.dumps({"command": command}))

        called: list[str] = []
        release = threading.Event()

        def run(value: str) -> None:
            called.append(value)
            if value == "slow":
                release.wait(10)

        with serve(api, "127.0.0.1", 0) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            device = Device(2000000001, f"ws://127.0.0.1:{server.socket.getsockname()[1]}")
            self.addCleanup(device.close, timeout=0)
            device.create_command("run", data_type=str, handler=run)
            wait_for(lambda: inbox)
            send("slow", "normal")
            wait_for(lambda: called == ["slow"])
            send("late", "high", start_within=0.2)
            for value, priority in [("n1", "normal"), ("n2", "normal"), ("h", "high")]:
                send(value, priority)
            started = time.monotonic()
            send("abort", "critical")
            wait_for(lambda: "abort" in results())
            self.assertLess(time.monotonic() - started, 0.5)
            wait_for(lambda: "late" in results())
            self.assertEqual(called, ["slow", "abort"])
            send("stalled", "critical", start_within=0.3, delay=0.5)
            sockets[0].send(json.dumps({"command": {"id": "old", "name": "run", "value": "old", "priority": "critical", "start_within": 10}}))
            wait_for(lambda: {"stalled", "old"} <= results().keys())
            release.set()
            wait_for(lambda: len(results()) == 8)
            server.shutdown()

        self.assertEqual(called, ["slow", "abort", "h", "n1", "n2"])
        self.assertEqual(results(), {"slow": True, "abort": True, "late": False, "h": True, "n1": True, "n2": True, "stalled": False, "old": False})

    def test_close_waits_until_everything_is_stored_and_then_makes_the_hardware_safe(self) -> None:
        stored: list[dict] = []
        events: list[str] = []
        sockets: list[ServerConnection] = []
        started = threading.Event()
        release = threading.Event()

        def api(socket: ServerConnection) -> None:
            events.append("connected")
            sockets.append(socket)
            with suppress(ConnectionClosed):
                for message in socket:
                    frame = json.loads(message)
                    if "seq" in frame:
                        time.sleep(0.001)
                        stored.append(frame["values"])
                        socket.send(json.dumps({"ack": frame["seq"]}))

        def run(value: str) -> None:
            events.append(value)
            started.set()
            release.wait(10)
            events.append("ended")

        with serve(api, "127.0.0.1", 0) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            url = f"ws://127.0.0.1:{server.socket.getsockname()[1]}"
            with Device(2000000001, url, on_connection_lost=lambda: events.append("safe")) as device:
                device.create_channel("a", data_type=int)
                device.create_command("run", data_type=str, handler=run)
                device.push({"a": 0})
                while not stored:
                    time.sleep(0.01)
                for value in ("first", "second"):
                    command = {"id": value, "name": "run", "value": value, "priority": "normal", "start_within": 10, "after": {"messages": 1, "ms": 0}}
                    sockets[0].send(json.dumps({"command": command}))
                self.assertTrue(started.wait(5))
                for i in range(1, 500):
                    device.push({"a": i})
                threading.Timer(1, release.set).start()
            self.assertEqual(events, ["connected", "first", "safe", "ended", "safe"], "the hardware is safe when close returns")
            device.close()
            with self.assertRaises(RuntimeError):
                device.push({"a": 500})
            time.sleep(1.5)
            server.shutdown()

        self.assertEqual([values["a"] for values in stored if values], list(range(500)))
        self.assertEqual(len(events), 5, "nothing connects or runs after close")

    def test_close_does_not_wait_forever_for_an_api_that_is_gone(self) -> None:
        device = Device(2000000001, NOWHERE)
        device.create_channel("a")
        device.push({"a": 1.0})
        started = time.monotonic()
        with self.assertLogs("praxis_device.device", "ERROR") as logs:
            device.close(timeout=0.2)
        self.assertLess(time.monotonic() - started, 4)
        self.assertTrue(any("the last 1 frames" in line for line in logs.output), logs.output)

    def test_every_connection_gets_the_definitions(self) -> None:
        frames: list[list[dict]] = []

        def api(socket: ServerConnection) -> None:
            frames.append([])
            number = len(frames)
            with suppress(ConnectionClosed):
                for message in socket:
                    frames[-1].append(json.loads(message))
                    if number > 2:
                        socket.send(json.dumps({"ack": frames[-1][-1]["seq"]}))
                    if len(frames[-1]) >= 4:
                        return

        with patch("praxis_device.device.RETRY_SECONDS", 0.05), patch("praxis_device.device.HEARTBEAT_SECONDS", 0.05), serve(api, "127.0.0.1", 0) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            device = Device(2000000001, f"ws://127.0.0.1:{server.socket.getsockname()[1]}")
            self.addCleanup(device.close, timeout=0)
            device.create_channel("a", data_type=int)
            device.create_channel("b")
            deadline = time.monotonic() + 10
            while len(frames) < 5:
                self.assertLess(time.monotonic(), deadline, frames)
                time.sleep(0.01)
            server.shutdown()

        definitions = {"a": {"unit": "", "type": "int"}, "b": {"unit": "", "type": "float"}}
        for number, received in enumerate(frames[1:4], start=2):
            defined = [frame["seq"] for frame in received if frame["channels"] == definitions]
            self.assertTrue(defined, f"connection {number} got no definitions")
        waiting = {frame["seq"] for received in frames[:2] for frame in received if frame["channels"]}
        self.assertLessEqual(len(waiting), 2, "a connection that confirms nothing must not add the definitions again and again")

    def test_burst_over_1000_pushes_in_one_millisecond_stays_strictly_increasing(self) -> None:
        device = Device(2000000001, NOWHERE)
        self.addCleanup(device.close, timeout=0)
        device.create_channel("a", data_type=int)
        with patch("time.time_ns", return_value=1_767_225_600_000_000_000):
            for i in range(1200):
                device.push({"a": i})
        times = [frame["time"] // 1000 for frame in frames(device)]
        self.assertEqual(len(times), 1200)
        self.assertTrue(all(b > a for a, b in zip(times, times[1:])))

    def test_malformed_server_messages_and_string_ack_do_not_wipe_buffer(self) -> None:
        done = threading.Event()

        def api(socket: ServerConnection) -> None:
            with suppress(ConnectionClosed):
                first = json.loads(socket.recv())
                socket.send("not json")
                socket.send(json.dumps({"ack": "oops"}))
                socket.send(json.dumps({"status": "unknown"}))
                socket.send(json.dumps({"command": {"id": "1", "name": "x", "priority": "normal", "after": None}}))
                done.wait(5)
                socket.send(json.dumps({"ack": first["seq"]}))

        with serve(api, "127.0.0.1", 0) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            device = Device(2000000001, f"ws://127.0.0.1:{server.socket.getsockname()[1]}/")
            self.addCleanup(device.close, timeout=0)
            device.create_channel("a")
            device.push({"a": 1.0})
            device.wait_until_connected(timeout=5)
            time.sleep(0.15)
            self.assertEqual(len(frames(device)), 1, "string ack must not delete buffered frames")
            self.assertTrue(device.is_connected)
            done.set()
            server.shutdown()

    def test_non_finite_and_oversized_values_are_rejected(self) -> None:
        device = Device(2000000001, NOWHERE)
        self.addCleanup(device.close, timeout=0)
        device.create_channel("f", data_type=float)
        device.create_channel("i", data_type=int)
        with self.assertRaises(ValueError):
            device.push({"f": 10**309})
        with self.assertRaises(ValueError):
            device.push({"f": float("inf")})
        with self.assertRaises(TypeError):
            device.push({"i": float("nan")})

    def test_corrupted_disk_buffer_recovers_on_startup(self) -> None:
        with TemporaryDirectory() as folder:
            corrupt = f"{folder}/2000000001.db"
            with open(corrupt, "wb") as handle:
                handle.write(b"not a sqlite database")
            with self.assertLogs("praxis_device.buffer", "ERROR"):
                device = Device(2000000001, NOWHERE, buffer_folder=folder)
            self.addCleanup(device.close, timeout=0)
            device.create_channel("a")
            device.push({"a": 1.0})
            self.assertEqual(len(frames(device)), 1)


if __name__ == "__main__":
    unittest.main()
