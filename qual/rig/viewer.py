"""Viewers that measure how old a value is when it arrives, and when they learn about an event."""

import asyncio
import json
import time
from collections.abc import Sequence
from contextlib import suppress
from dataclasses import dataclass, field
from multiprocessing.synchronize import Event
from typing import Any

from websockets.asyncio.client import connect
from websockets.exceptions import WebSocketException
from websockets.typing import Origin

from rig.mission import Device
from rig.worker import wait_for_stop


@dataclass
class SeenEvent:
    text: str
    level: str
    device: str | None
    started: float  # The time that Praxis gives, in seconds.
    seen: float  # The time this viewer first saw it.


@dataclass
class ViewerReport:
    latencies: list[tuple[float, float]] = field(default_factory=list)  # Due time and latency of each frame, in seconds.
    events: dict[str, SeenEvent] = field(default_factory=dict)
    disconnections: list[tuple[float, str]] = field(default_factory=list)
    messages: int = 0


class _Freshness:
    """Gives every due frame a latency. Praxis shows only the newest value, so a frame that it skipped was late until the next one came.

    Without this correction a viewer that freezes for 3 seconds would count one slow value instead of all values it missed.
    """

    def __init__(self, devices: Sequence[Device], report: ViewerReport) -> None:
        self._owner = {key: device for device in devices for column in device.columns for key in column.keys()}
        self._last: dict[int, int] = {}
        self._report = report

    def add(self, times: dict[str, float], now: float) -> None:
        newest: dict[int, tuple[Device, float]] = {}
        for key, time_ms in times.items():
            device = self._owner.get(key)
            if device and (device.id not in newest or time_ms > newest[device.id][1]):
                newest[device.id] = (device, time_ms)
        for device, time_ms in newest.values():
            frame = device.frame_at(time_ms)
            for seq in range(self._last.get(device.id, frame - 1) + 1, frame + 1):
                self._report.latencies.append((device.due(seq), now - device.due(seq)))
            self._last[device.id] = max(frame, self._last.get(device.id, frame))

    def close(self, now: float) -> None:
        """Counts the frames that were due but never came. Their latency is at least the time until now."""
        devices = {device.id: device for device in self._owner.values()}
        for device in devices.values():
            for seq in range(self._last.get(device.id, -1) + 1, device.last_due(now) + 1):
                self._report.latencies.append((device.due(seq), now - device.due(seq)))


async def _watch(url: str, origin: str, cookie: str, channels: Sequence[str], freshness: _Freshness, report: ViewerReport) -> None:
    while True:
        try:
            async with connect(
                f"{url}/ws/live", origin=Origin(origin), additional_headers={"Cookie": cookie}, compression=None, max_size=None
            ) as socket:
                await socket.send(json.dumps({"channels": list(channels)}))
                async for text in socket:
                    now = time.time()
                    message: dict[str, Any] = json.loads(text)
                    report.messages += 1
                    freshness.add(message.get("times", {}), now)
                    for event in message.get("events", ()):
                        if event["id"] not in report.events:
                            seen = SeenEvent(event["text"], event["level"], event["device"], event["start"] / 1000, now)
                            report.events[event["id"]] = seen
            report.disconnections.append((time.time(), "closed"))
        except (OSError, WebSocketException, TimeoutError) as error:
            report.disconnections.append((time.time(), str(error)))
        await asyncio.sleep(0.5)


async def watch(
    devices: Sequence[Device], url: str, origin: str, cookie: str, channels: Sequence[str], viewers: int, stop: Event
) -> list[ViewerReport]:
    """Runs viewers of the same channels until `stop`."""
    reports = [ViewerReport() for _ in range(viewers)]
    freshness = [_Freshness(devices, report) for report in reports]
    tasks = [
        asyncio.create_task(_watch(url, origin, cookie, channels, fresh, report))
        for fresh, report in zip(freshness, reports, strict=True)
    ]
    await wait_for_stop(stop)
    now = time.time()
    for task in tasks:
        task.cancel()
    for task in tasks:
        with suppress(asyncio.CancelledError):
            await task
    for fresh in freshness:
        fresh.close(now)
    return reports
