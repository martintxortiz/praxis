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

        def api(socket: ServerConnection) -> None:
            live_from.append(socket.request.path.split("=")[1])
            with suppress(ConnectionClosed):
                for message in socket:
                    frame = json.loads(message)
                    if len(live_from) == 1 and frame["seq"] == 3:
                        return  # the first connection dies with a frame that was sent but not stored
                    stored[frame["seq"]] = frame
                    socket.send(json.dumps({"ack": frame["seq"]}))

        # The device starts first, so its values have to wait for the API.
        with serve(api, "127.0.0.1", 0) as server:
            device = Device("test", f"ws://127.0.0.1:{server.socket.getsockname()[1]}")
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
        self.assertEqual([stored[i]["channels"] for i in range(2)], [{"a": {"unit": "%"}, "b": {"unit": ""}}, {}])
        self.assertGreaterEqual(int(live_from[1]), 10)
        self.assertGreater(waiting_from(device), 9, "values that are stored should be forgotten")

    def test_only_accepts_channels_that_exist_with_the_right_type(self) -> None:
        device = Device("test", NOWHERE)
        with self.assertRaises(ValueError):
            device.create_channel("not a name")
        for name, kind in [("f", float), ("i", int), ("b", bool), ("s", str)]:
            device.create_channel(name, type=kind)
        for values in ({"unknown": 1.0},):
            with self.assertRaises(ValueError):
                device.push(values)
        for wrong in ({"f": "1"}, {"f": True}, {"i": 1.5}, {"i": True}, {"b": 1}, {"s": 1}):
            with self.assertRaises(TypeError, msg=wrong):
                device.push(wrong)
        device.push({"f": 1, "i": 2, "b": True, "s": "x"})
        device.push({"f": float("nan"), "i": None})
        self.assertEqual([json.loads(text)["values"] for _, text in device._frames], [{"f": 1, "i": 2, "b": True, "s": "x"}, {"f": None, "i": None}])

    def test_a_full_buffer_loses_the_oldest(self) -> None:
        device = Device("test", NOWHERE)
        device.create_channel("a")
        with patch("device.device.MAX_FRAMES", 2):
            for i in range(5):
                device.push({"a": i})
        self.assertEqual([seq for seq, _ in device._frames], [3, 4])


if __name__ == "__main__":
    unittest.main()
