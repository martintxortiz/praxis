import asyncio
import time
from collections.abc import Iterable
from typing import NamedTuple

from fastapi import WebSocket

from praxis_api.nodes.models import DataType
from praxis_api.telemetry.models import CommandResult, Frame, Value


class DeviceLink:
    """One connection of a device."""

    def __init__(self, device_id: str, socket: WebSocket, session: str = ""):
        self.device_id = device_id
        self.session = session  # one run of the program on the device, in which `seq` counts up. Empty for older devices.
        self.socket = socket
        self.commands: dict[str, DataType] = {}
        # Commands that wait for a result, by request id. They belong to this connection, so a new one never repeats them.
        self.pending: dict[str, asyncio.Future[CommandResult | None]] = {}
        self.is_open = True
        self.refused: set[str] = set()  # channels with values that were not accepted, to report each only once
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
    value: Value
    time: int  # Unix nanoseconds, by the clock of the device
    link: DeviceLink
    received_at: float  # by our monotonic clock, because the clock of the device can be wrong


class Viewer:
    """One browser: the channels it shows, and what changed since the last message to it."""

    def __init__(self) -> None:
        self.channels: frozenset[str] = frozenset()
        self.changes: dict[str, list[Reading]] = {}  # in the order they were measured, so the last one is the current value

    def add(self, channel: str, reading: Reading) -> None:
        """Keeps the lowest, the highest and the newest value, so that a short peak is never lost and memory stays bounded."""
        readings = self.changes.setdefault(channel, [])
        readings.append(reading)
        if len(readings) > 3:
            numbers = [older for older in readings[:-1] if isinstance(older.value, (int, float))]
            peaks = (min(numbers, key=_value), max(numbers, key=_value)) if numbers else ()
            self.changes[channel] = [older for older in numbers if any(older is peak for peak in peaks)] + [reading]


def _value(reading: Reading) -> Value:
    return reading.value


def _fits(type: DataType, value: bool | float | str) -> bool:
    """Whether a channel can have this value. Every number in a frame is read as a float, which is exact for integers below 2^53."""
    if type is DataType.INT:
        return isinstance(value, float) and value.is_integer() and abs(value) < 2**53
    return type.accepts(value)


class Hub:
    """The current value of every channel. Kept in memory, so the API has to run as a single process."""

    def __init__(self) -> None:
        self.tree_version = 0  # goes up when a device adds or changes channels in the tree
        self.latest: dict[str, Reading] = {}
        self.types: dict[str, DataType] = {}  # what devices defined since the API started
        self.commandable: dict[str, DeviceLink] = {}  # the connected devices that take commands
        self.connections: dict[str, int] = {}  # how many each device has. It stays at 0 when a device is gone.
        self._viewers: dict[str, set[Viewer]] = {}  # by the channels they show

    def show(self, viewer: Viewer, channels: Iterable[str]) -> None:
        """Replaces the channels of a viewer, and gives it the current value of all of them. No channels removes it."""
        for channel in viewer.channels:
            self._viewers[channel].discard(viewer)
            if not self._viewers[channel]:
                del self._viewers[channel]
        viewer.channels = frozenset(channels)
        for channel in viewer.channels:
            self._viewers.setdefault(channel, set()).add(viewer)
        viewer.changes = {channel: [self.latest[channel]] for channel in viewer.channels if channel in self.latest}

    def refuse(self, link: DeviceLink, frame: Frame, is_live: bool) -> str | None:
        """Removes values that would make a channel wrong, and keeps the others. Returns the problems that are new, or None."""
        problems: dict[str, str] = {}
        for channel in frame.values.keys() | frame.channels.keys():
            latest = self.latest.get(channel)
            if latest and latest.link.is_open and latest.link.device_id != link.device_id:
                frame.channels.pop(channel, None)
                if is_live:  # older values are from before the other device had the channel
                    frame.values.pop(channel, None)
                    problems[channel] = f"device {latest.link.device_id} is sending this channel already"
        self.types |= {channel: definition.type for channel, definition in frame.channels.items() if definition.type}
        for channel, value in list(frame.values.items()):
            type = self.types.get(channel)
            if type and value is not None and not _fits(type, value):
                del frame.values[channel]
                problems[channel] = f"{str(value)[:50]!r} is not a valid {type}"
        new = {channel: problem for channel, problem in problems.items() if channel not in link.refused}
        link.refused |= new.keys()
        return "; ".join(f"{channel}: {problem}" for channel, problem in new.items()) or None

    def publish(self, link: DeviceLink, values: dict[str, Value], measured_at: int) -> None:
        for channel, value in values.items():
            reading = self.latest[channel] = Reading(value, measured_at, link, time.monotonic())
            for viewer in self._viewers.get(channel, ()):
                viewer.add(channel, reading)

    def join(self, link: DeviceLink) -> None:
        """Starts a connection. A device can have two for a moment, when it is back before the old one is known to be dead."""
        self.connections[link.device_id] = self.connections.get(link.device_id, 0) + 1

    def drop(self, link: DeviceLink) -> None:
        """Ends a connection. Its last values stay, and viewers see by their age that they are stale."""
        link.is_open = False
        self.connections[link.device_id] -= 1
        if self.commandable.get(link.device_id) is link:
            del self.commandable[link.device_id]
        for id in link.pending:
            link.finish(id, None)


hub = Hub()
