import asyncio
import time
from typing import NamedTuple

from praxis_api.telemetry.models import Value


class DeviceLink:
    """One connection of a device."""

    def __init__(self, device_id: str):
        self.device_id = device_id
        self.stored_seq = -1
        self.stored = asyncio.Event()

    def confirm(self, seq: int) -> None:
        """Everything up to `seq` is in the database."""
        self.stored_seq = seq
        self.stored.set()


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

    def publish(self, link: DeviceLink, values: dict[str, Value], measured_at: int) -> None:
        self.version += 1
        for channel, value in values.items():
            self.latest[channel] = Reading(self.version, value, measured_at, link)

    def drop(self, link: DeviceLink) -> None:
        """Clears what this connection reported last. Otherwise a lost device would look like a steady one."""
        lost = {channel: None for channel, reading in self.latest.items() if reading.link is link}
        self.publish(link, lost, time.time_ns())


hub = Hub()
