import json
import logging
import math
import re
import threading
import time
from collections import deque
from contextlib import suppress

from websockets.exceptions import WebSocketException
from websockets.sync.client import ClientConnection, connect

logger = logging.getLogger(__name__)

type Value = float | bool | str | None

# ponytail: kept in memory, so stopping the device loses what was not stored yet. Write it to disk if that ever matters.
MAX_FRAMES = 100_000
HEARTBEAT_SECONDS = 1  # the API disconnects a device that is silent for 5 seconds
TIMEOUT_SECONDS = 5
RETRY_SECONDS = 1


class Device:
    """Sends channels to the Praxis API: create them, then push their values.

    The connection is kept open in the background. Values are kept until the API has stored them, also while it is offline.
    """

    def __init__(self, device_id: str, url: str = "ws://127.0.0.1:8000/api/v1/ws/ingest"):
        self._types: dict[str, type] = {}
        self._new_channels: dict[str, dict[str, str]] = {}  # sent along with the next frame
        self._frames: deque[tuple[int, str]] = deque()  # not stored by the API yet
        self._sent = 0  # how many of those were sent over the current connection
        self._next_seq = 0
        self._changed = threading.Condition()  # guards everything above
        threading.Thread(target=self._run, args=(f"{url}/{device_id}",), daemon=True).start()

    def create_channel(self, name: str, unit: str = "", type: type[float | int | bool | str] = float) -> None:
        """Defines a channel. It has this name everywhere: in the database and on every screen."""
        if not re.fullmatch(r"[A-Za-z0-9_]{1,128}", name):
            raise ValueError(f"{name!r} can only contain letters, numbers and underscores")
        with self._changed:
            self._types[name] = type
            self._new_channels[name] = {"unit": unit}

    def push(self, values: dict[str, Value]) -> None:
        """Sends what was measured just now. Never waits. None or NaN means that there is no valid reading."""
        now = time.time_ns()
        checked = {name: self._check(name, value) for name, value in values.items()}
        with self._changed:
            frame = {"seq": self._next_seq, "time": now, "values": checked, "channels": self._new_channels}
            self._frames.append((self._next_seq, json.dumps(frame)))
            self._new_channels = {}
            self._next_seq += 1
            if len(self._frames) > MAX_FRAMES:
                self._frames.popleft()
                self._sent = max(0, self._sent - 1)
                if self._next_seq % 1000 == 0:
                    logger.error("The API has been unavailable for too long: losing the oldest values")
            self._changed.notify()

    def _check(self, name: str, value: Value) -> Value:
        if name not in self._types:
            raise ValueError(f"{name!r} does not exist, use create_channel first")
        expected = self._types[name]
        if value is None or (isinstance(value, float) and not math.isfinite(value)):
            return None
        # In Python True is also an int, and an int is fine where a float is expected.
        accepted = (float, int) if expected is float else expected
        if not isinstance(value, accepted) or isinstance(value, bool) != (expected is bool):
            raise TypeError(f"{name} is a {expected.__name__} channel, but got {value!r}")
        return value

    # Everything below runs in the background thread.

    def _run(self, url: str) -> None:
        while True:
            try:
                # Values from before this connection are stored, but not shown as live.
                with connect(
                    f"{url}?live_from={self._next_seq}",
                    open_timeout=TIMEOUT_SECONDS,
                    ping_interval=TIMEOUT_SECONDS,
                    ping_timeout=TIMEOUT_SECONDS,
                    close_timeout=1,
                ) as socket:
                    logger.info("Connected")
                    self._sent = 0
                    while True:
                        self._read_answers(socket)
                        socket.send(self._next_frame())
            except (OSError, WebSocketException) as error:
                logger.warning("Not connected: %s", error)
            time.sleep(RETRY_SECONDS)

    def _next_frame(self) -> str:
        with self._changed:
            if self._sent == len(self._frames):
                self._changed.wait(HEARTBEAT_SECONDS)
            nothing_new = self._sent == len(self._frames)
        if nothing_new:
            self.push({})  # shows the API that the device is still there
        with self._changed:
            self._sent += 1
            return self._frames[self._sent - 1][1]

    def _read_answers(self, socket: ClientConnection) -> None:
        with suppress(TimeoutError):
            while True:
                answer = json.loads(socket.recv(timeout=0))
                if "error" in answer:
                    logger.error("The API rejected values: %s", answer["error"])
                    continue
                with self._changed:
                    while self._frames and self._frames[0][0] <= answer["ack"]:
                        self._frames.popleft()
                        self._sent -= 1
