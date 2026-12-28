import json
import threading
import time
import unittest
from contextlib import suppress
from unittest.mock import patch

from websockets.exceptions import ConnectionClosed
from websockets.sync.server import ServerConnection, serve

from device import Device

NOWHERE = "ws://127.0.0.1:9"  # nothing listens here, so these tests cannot reach a real API


def waiting_from(device: Device) -> int:
    """The first value that is not stored yet."""
    with device._changed:
        return device._frames[0][0] if device._frames else device._next_seq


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
                        return  # the first connection dies with a frame that was sent but not stored
                    stored[frame["seq"]] = frame
                    socket.send(json.dumps({"ack": frame["seq"]}))

        # The device starts first, so its values have to wait for the API.
        with serve(api, "127.0.0.1", 0) as server:
            device = Device(2000000001, f"ws://127.0.0.1:{server.socket.getsockname()[1]}", key="praxis_1")
            device.create_channel("a", unit="%", type=float)
            device.create_channel("b", type=str)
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
        with patch("time.time_ns", side_effect=[5_000_000_100, 5_000_000_900, 5_000_000_950, 1_000_000_000]):
            for _ in range(4):
                device.push({})
        times = [json.loads(text)["time"] for _, text in device._frames]
        self.assertEqual(times, [5_000_000_100, 5_000_001_100, 5_000_002_100, 1_000_000_000])

    def test_a_timestamp_of_the_hardware_is_never_changed(self) -> None:
        device = Device(2000000001, NOWHERE)
        for name in ("a", "b"):
            device.create_channel(name)
        start = 1_767_225_600_000_000_000
        with patch("time.time_ns", return_value=start + 5_000_000_000):
            device.push({"a": 1.0}, timestamp_ns=start)
            device.push({"a": 2.0}, timestamp_ns=start + 1_000_000)
            device.push({"b": 1.0}, timestamp_ns=start)  # another card, which measured at the same time
            device.push({"a": 3.0})
        times = [json.loads(text)["time"] - start for _, text in device._frames]
        self.assertEqual(times, [0, 1_000_000, 0, 5_000_000_000])

        for wrong in (time.time(), True, "1767225600000000000"):
            with self.assertRaises(TypeError, msg=wrong):
                device.push({"a": 4.0}, timestamp_ns=wrong)
        # Seconds, milliseconds, microseconds, time since the hardware was turned on, and too big for the API.
        for wrong in (start // 10**9, start // 10**6, start // 1000, 3600 * 10**9, -1, 2**63):
            with self.assertRaises(ValueError, msg=wrong):
                device.push({"a": 4.0}, timestamp_ns=wrong)
        self.assertEqual(len(device._frames), 4)

    def test_only_accepts_channels_that_exist_with_the_right_type(self) -> None:
        device = Device(2000000001, NOWHERE)
        with self.assertRaises(ValueError):
            Device("test", NOWHERE)
        with self.assertRaises(ValueError):
            device.create_channel("not a name")
        with self.assertRaises(ValueError):
            device.create_channel("l", type=list)
        for name, kind in [("f", float), ("i", int), ("b", bool), ("s", str)]:
            device.create_channel(name, type=kind)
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
        self.assertEqual([json.loads(text)["values"] for _, text in device._frames], [{"f": 1, "i": 2, "b": True, "s": "x"}, {"f": None, "i": None}])

    def test_an_event_is_a_bool_channel(self) -> None:
        device = Device(2000000001, NOWHERE)
        device.create_event("hot", system="Propulsion", level="critical", text="Too hot")
        device.push({"hot": True})
        frame = json.loads(device._frames[0][1])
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
            device.create_channel(name, type=str)
        device.push(values)
        frames = [json.loads(text) for _, text in device._frames]
        self.assertTrue(all(len(text) <= 1_000_000 for _, text in device._frames))
        self.assertEqual([frame["seq"] for frame in frames], list(range(len(frames))))
        self.assertEqual(len({frame["time"] for frame in frames}), 1)
        self.assertEqual({name: value for frame in frames for name, value in frame["values"].items()}, values)
        self.assertEqual({name for frame in frames for name in frame["channels"]}, set(values))

    def test_a_full_buffer_loses_the_oldest(self) -> None:
        device = Device(2000000001, NOWHERE)
        device.create_channel("a")
        with patch("device.device.MAX_FRAMES", 2):
            for i in range(5):
                device.push({"a": i})
        self.assertEqual([seq for seq, _ in device._frames], [3, 4])

    def test_commands_run_beside_the_connection_and_never_after_it(self) -> None:
        connections: list[ServerConnection] = []
        inbox: list[tuple[int, dict]] = []  # the number of the connection, and the message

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
            device = Device(2000000001, f"ws://127.0.0.1:{server.socket.getsockname()[1]}")
            device.create_channel("state", type=bool)
            device.register_command("lamp", type=bool, handler=lamp)
            device.register_command("broken", type=float, handler=broken)
            for name in ("lamp", "state", "not a name"):
                with self.assertRaises(ValueError):
                    device.register_command(name, type=bool, handler=lamp)
            with self.assertRaises(ValueError):
                device.create_channel("lamp")

            announcement = {"commands": {"lamp": {"type": "bool"}, "broken": {"type": "float"}}}
            wait_for(lambda: (1, announcement) in inbox)
            send("1", "lamp", True)
            send("2", "lamp", 1)
            send("3", "broken", 1)
            send("4", "missing", True)
            wait_for(lambda: len(results(1)) == 4)
            self.assertEqual([(r["id"], r["ok"]) for r in results(1)], [("1", True), ("2", False), ("3", False), ("4", False)])
            self.assertEqual(results(1)[2]["error"], "no power")

            send("5", "lamp", False)  # hangs
            send("6", "lamp", True)  # waits for it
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
        self.assertEqual(called, [True, False, True], "a command that waited while the connection was lost does not run")

    def test_a_lost_connection_is_handled_before_the_next_one(self) -> None:
        events: list[str] = []
        done = threading.Event()

        def api(socket: ServerConnection) -> None:
            events.append("connected")
            if events.count("connected") == 3:
                done.set()
            socket.recv(timeout=5)  # returning closes the connection

        def make_safe() -> None:
            events.append("lost")
            time.sleep(0.2)
            events.append("safe")
            raise RuntimeError("must not stop the device from connecting again")

        with patch("device.device.RETRY_SECONDS", 0.05), serve(api, "127.0.0.1", 0) as server:
            url = f"ws://127.0.0.1:{server.socket.getsockname()[1]}"
            Device(2000000001, NOWHERE, on_connection_lost=lambda: events.append("never connected"))
            Device(2000000001, url, on_connection_lost=make_safe)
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
            device.register_command("run", type=str, handler=run)
            wait_for(lambda: inbox)
            send("slow", "normal")
            wait_for(lambda: called == ["slow"])
            send("late", "high", start_within=0.2)
            for value, priority in [("n1", "normal"), ("n2", "normal"), ("h", "high")]:
                send(value, priority)
            started = time.monotonic()
            send("abort", "critical")  # nothing is pushed, so this also shows that receiving does not wait for sending
            wait_for(lambda: "abort" in results())
            self.assertLess(time.monotonic() - started, 0.5)
            wait_for(lambda: "late" in results())  # answered while the handler is still busy
            self.assertEqual(called, ["slow", "abort"])
            send("stalled", "critical", start_within=0.3, delay=0.5)  # the network held it up, and nothing else is running
            sockets[0].send(json.dumps({"command": {"id": "old", "name": "run", "value": "old", "priority": "critical", "start_within": 10}}))
            wait_for(lambda: {"stalled", "old"} <= results().keys())
            release.set()
            wait_for(lambda: len(results()) == 8)
            server.shutdown()

        self.assertEqual(called, ["slow", "abort", "h", "n1", "n2"])
        self.assertEqual(results(), {"slow": True, "abort": True, "late": False, "h": True, "n1": True, "n2": True, "stalled": False, "old": False})

    def test_every_connection_gets_the_definitions(self) -> None:
        frames: list[list[dict]] = []  # of each connection

        def api(socket: ServerConnection) -> None:
            frames.append([])
            number = len(frames)
            with suppress(ConnectionClosed):
                for message in socket:
                    frames[-1].append(json.loads(message))
                    if number > 2:  # the first two never confirm anything
                        socket.send(json.dumps({"ack": frames[-1][-1]["seq"]}))
                    if len(frames[-1]) >= 4:
                        return

        with patch("device.device.RETRY_SECONDS", 0.05), patch("device.device.HEARTBEAT_SECONDS", 0.05), serve(api, "127.0.0.1", 0) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            device = Device(2000000001, f"ws://127.0.0.1:{server.socket.getsockname()[1]}")
            device.create_channel("a", type=int)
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


if __name__ == "__main__":
    unittest.main()
