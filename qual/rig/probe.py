"""One device connection under full control of a test, for input that a normal device never sends."""

import json
import math
import time
from types import TracebackType
from typing import Any, Self

from websockets.exceptions import ConnectionClosed
from websockets.sync.client import connect

from rig.bench import Bench


class Probe:
    def __init__(self, bench: Bench, device: int, *, live_from: int = 0, session: str = "") -> None:
        url = f"{bench.url}/ws/ingest/{device}?live_from={live_from}&session={session}"
        self._socket = connect(url, additional_headers={"Authorization": f"Bearer {bench.key}"}, compression=None, max_size=None)
        self.acknowledged = -1
        self.errors: list[str] = []

    def __enter__(self) -> Self:
        return self

    def __exit__(self, kind: type[BaseException] | None, error: BaseException | None, trace: TracebackType | None) -> None:
        self._socket.close()

    def send(self, message: str | bytes | dict[str, Any]) -> None:
        self._socket.send(json.dumps(message) if isinstance(message, dict) else message)

    def read(self, seconds: float) -> None:
        """Takes the answers that arrive within this time."""
        deadline = time.monotonic() + seconds
        while (left := deadline - time.monotonic()) > 0:
            try:
                answer = json.loads(self._socket.recv(timeout=left))
            except TimeoutError:
                return
            self.acknowledged = max(self.acknowledged, answer.get("ack", -1))
            if "error" in answer:
                self.errors.append(answer["error"])

    def wait_for(self, seq: int, seconds: float, *, keep_alive: bool = False) -> float:
        """Seconds until the API acknowledges this frame, or infinity."""
        start = time.monotonic()
        while (passed := time.monotonic() - start) < seconds:
            try:
                self.read(0.1)
                if self.acknowledged >= seq:
                    return passed
                if keep_alive and passed % 1 < 0.1:
                    self.send({"seq": seq + 1, "time": time.time_ns(), "values": {}})
            except ConnectionClosed:
                return math.inf
        return math.inf
