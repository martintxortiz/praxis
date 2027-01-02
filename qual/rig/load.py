"""The load generator. It sends each frame at its due time and does not wait for the server."""

import asyncio
import json
import secrets
import time
from collections.abc import Sequence
from contextlib import suppress
from dataclasses import dataclass, field
from multiprocessing.synchronize import Event

from websockets.asyncio.client import ClientConnection, connect
from websockets.exceptions import WebSocketException

from rig.mission import Device, Renderer
from rig.worker import wait_for_stop


@dataclass
class SenderReport:
    device: Device
    frames_due: int = 0  # Every frame that a real device would have measured.
    frames_acknowledged: int = 0
    acknowledgements: list[tuple[float, float]] = field(default_factory=list)  # Due time and latency of each frame, in seconds.
    lags: list[tuple[float, float]] = field(default_factory=list)  # Due time and how late the generator noticed it.
    connections: int = 0
    disconnections: list[tuple[float, str]] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    commands: int = 0

    @property
    def samples_waiting(self) -> int:
        """Samples that Praxis never acknowledged."""
        return (self.frames_due - self.frames_acknowledged) * self.device.samples_per_frame * self.device.channels


class Sender:
    """One device. After a lost connection it sends each frame again that the API did not acknowledge, as the device library does."""

    def __init__(self, device: Device, url: str, key: str, *, delay: float = 0, reconnect_every: float = 0) -> None:
        self._renderer = Renderer(device)
        self._url = f"{url}/ws/ingest/{device.id}?session={secrets.token_hex(8)}"
        self._headers = {"Authorization": f"Bearer {key}"}
        self._delay = delay
        self._reconnect_every = reconnect_every
        self._due = -1
        self._is_due = asyncio.Event()
        self._is_done = asyncio.Event()
        self.report = SenderReport(device)

    async def run(self, stop: Event, drain_seconds: float) -> SenderReport:
        connection = asyncio.create_task(self._stay_connected())
        ticks = asyncio.create_task(self._tick())
        await wait_for_stop(stop)
        ticks.cancel()
        self.report.frames_due = self._due + 1
        if self.report.frames_acknowledged < self.report.frames_due:
            with suppress(TimeoutError):
                await asyncio.wait_for(self._is_done.wait(), drain_seconds)
        connection.cancel()
        with suppress(asyncio.CancelledError):
            await connection
        return self.report

    async def _tick(self) -> None:
        device = self.report.device
        while True:
            due = device.due(self._due + 1) + self._delay
            await asyncio.sleep(max(0.0, due - time.time()))
            now = time.time()
            if now < due:
                continue
            self.report.lags.append((due, now - due))
            self._due += 1
            self._is_due.set()

    async def _stay_connected(self) -> None:
        while True:
            try:
                live_from = self._due + 1
                async with connect(f"{self._url}&live_from={live_from}", additional_headers=self._headers, compression=None, ping_interval=5, ping_timeout=5) as socket:  # As the library does.
                    self.report.connections += 1
                    await self._exchange(socket)
            except (OSError, WebSocketException, TimeoutError) as error:
                self.report.disconnections.append((time.time(), str(error)))
            await asyncio.sleep(1)

    async def _exchange(self, socket: ClientConnection) -> None:
        """Reads and writes until the connection is lost, or until it is time for a planned reconnect."""
        tasks = (asyncio.create_task(self._read(socket)), asyncio.create_task(self._send(socket)))
        try:
            done, _ = await asyncio.wait(tasks, timeout=self._reconnect_every or None, return_when=asyncio.FIRST_COMPLETED)
        finally:
            for task in tasks:
                task.cancel()
            ended = await asyncio.gather(*tasks, return_exceptions=True)
        if done:
            self.report.disconnections.append((time.time(), f"{socket.close_code} {socket.close_reason}"))
        for error in ended:
            if isinstance(error, Exception) and not isinstance(error, (OSError, WebSocketException)):
                raise error

    async def _send(self, socket: ClientConnection) -> None:
        if commands := self.report.device.commands:
            await socket.send(json.dumps({"commands": {name: {"type": "bool"} for name in commands}}))
        first = seq = self.report.frames_acknowledged
        while True:
            while seq <= self._due:
                await socket.send(self._renderer.frame(seq, time.time_ns(), with_channels=seq == first))
                seq += 1
            self._is_due.clear()
            try:
                await asyncio.wait_for(self._is_due.wait(), 1)
            except TimeoutError:  # Praxis disconnects a device that is silent for 5 seconds. The library sends such a sign of life too.
                if seq > 0:
                    await socket.send(f'{{"seq":{seq - 1},"time":{time.time_ns()},"values":{{}}}}')

    async def _read(self, socket: ClientConnection) -> None:
        report = self.report
        async for text in socket:
            message = json.loads(text)
            if "ack" in message:
                now = time.time()
                for seq in range(report.frames_acknowledged, message["ack"] + 1):
                    due = report.device.due(seq)
                    report.acknowledgements.append((due, now - due))
                report.frames_acknowledged = max(report.frames_acknowledged, message["ack"] + 1)
                if report.frames_due and report.frames_acknowledged >= report.frames_due:
                    self._is_done.set()
            elif "command" in message:
                report.commands += 1
                await socket.send(json.dumps({"result": {"id": message["command"]["id"], "ok": True, "error": None}}))
            else:
                report.errors.append(str(message)[:500])


async def send(
    devices: Sequence[Device], url: str, key: str, drain_seconds: float, delay: float, reconnect_every: float, stop: Event
) -> list[SenderReport]:
    """Sends the frames of these devices until `stop`, then waits for the last acknowledgements."""
    senders = [Sender(device, url, key, delay=delay, reconnect_every=reconnect_every) for device in devices]
    return list(await asyncio.gather(*(sender.run(stop, drain_seconds) for sender in senders)))
