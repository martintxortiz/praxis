import asyncio
import time
from typing import NamedTuple

from fastapi import WebSocket

from praxis_api.nodes.models import DataType
from praxis_api.telemetry.models import CommandResult, Value


class DeviceLink:
    """One connection of a device."""

    def __init__(self, device_id: str, socket: WebSocket):
        self.device_id = device_id
        self.socket = socket
        self.commands: dict[str, DataType] = {}
        # Commands that wait for a result, by request id. They belong to this connection, so a new one never repeats them.
        self.pending: dict[str, asyncio.Future[CommandResult | None]] = {}
        self.stored_seq = -1
        self.stored = asyncio.Event()

    def confirm(self, seq: int) -> None:
        """Everything up to `seq` is in the database."""
        self.stored_seq = seq
        self.stored.set()

    def finish(self, id: str, result: CommandResult | None) -> bool:
        """Passes a result to whoever waits for it. None means that it will never come."""
        waiting = self.pending.get(id)
        if waiting is None or waiting.done():
            return False
        waiting.set_result(result)
        return True


class Reading(NamedTuple):
    version: int
    value: Value
    time: int  # Unix nanoseconds, by the clock of the device
    link: DeviceLink


class Hub:
    """The current value of every channel. Kept in memory, so the API has to run as a single process."""

    def __init__(self) -> None:
        self.version = 0  # goes up with every change, so each viewer can tell what it has not sent yet
        self.tree_version = 0  # goes up when a device adds or changes channels in the tree
        self.latest: dict[str, Reading] = {}
        self.commandable: dict[str, DeviceLink] = {}  # the connected devices that take commands

    def publish(self, link: DeviceLink, values: dict[str, Value], measured_at: int) -> None:
        self.version += 1
        for channel, value in values.items():
            self.latest[channel] = Reading(self.version, value, measured_at, link)

    def drop(self, link: DeviceLink) -> None:
        """Clears what this connection reported last. Otherwise a lost device would look like a steady one."""
        if self.commandable.get(link.device_id) is link:
            del self.commandable[link.device_id]
        for id in link.pending:
            link.finish(id, None)
        lost = {channel: None for channel, reading in self.latest.items() if reading.link is link}
        self.publish(link, lost, time.time_ns())


hub = Hub()
