"""The devices of the mission profile and the data that describes itself.

A device sends sample number n at start + n * period. The value follows from n alone:
a number channel sends n, a state sends n modulo 2, and an event changes every EVENT_SAMPLES samples.
A stored row therefore proves its own time and value, and a lost frame can be made again.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from typing import Any, Literal

type Kind = Literal["number", "state", "event"]

EVENT_SAMPLES = 200
FILL = "@"  # The place of the values in a frame template. No channel name contains it.


@dataclass(frozen=True)
class Column:
    """Channels that share one kind of value."""

    prefix: str
    channels: int
    kind: Kind = "number"

    def keys(self) -> list[str]:
        return [f"{self.prefix}_{index}" for index in range(self.channels)]

    def definition(self) -> str:
        if self.kind == "event":
            return '{"type":"bool","event":{"system":"Rig","level":"warning","text":"Rig event"}}'
        return '{"type":"float"}' if self.kind == "number" else '{"type":"bool"}'

    def value(self, n: int) -> int | bool:
        if self.kind == "number":
            return n
        return bool(n % 2 if self.kind == "state" else n // EVENT_SAMPLES % 2)


@dataclass(frozen=True)
class Device:
    id: int
    period_us: int
    samples_per_frame: int
    columns: tuple[Column, ...]
    commands: tuple[str, ...] = ()
    start_us: int = 0

    @property
    def channels(self) -> int:
        return sum(column.channels for column in self.columns)

    @property
    def samples_per_second(self) -> float:
        return self.channels * 1e6 / self.period_us

    @property
    def frame_seconds(self) -> float:
        return self.period_us * self.samples_per_frame / 1e6

    def due(self, seq: int) -> float:
        """The time of the newest sample in a frame, which is the moment a real device could first send it."""
        return (self.start_us + ((seq + 1) * self.samples_per_frame - 1) * self.period_us) / 1e6

    def last_due(self, now: float) -> int:
        """The number of the newest frame that is due, or -1."""
        n = (now * 1e6 - self.start_us) // self.period_us
        return max(-1, int((n + 1) // self.samples_per_frame) - 1)

    def frame_at(self, time_ms: float) -> int:
        """The number of the frame whose newest sample has this time."""
        n = round((time_ms * 1000 - self.start_us) / self.period_us)
        return (n + 1) // self.samples_per_frame - 1


class Renderer:
    """Makes the text of a frame. All channels of a column share one text, which keeps the generator fast."""

    def __init__(self, device: Device) -> None:
        self._device = device
        self._templates = [(column, ",".join(f'"{key}":{FILL}' for key in column.keys())) for column in device.columns]
        self._channels = ",".join(f'"{key}":{column.definition()}' for column in device.columns for key in column.keys())

    def frame(self, seq: int, sent_ns: int, *, with_channels: bool) -> str:
        size = self._device.samples_per_frame
        numbers = range(seq * size, (seq + 1) * size)
        times = ",".join(str((self._device.start_us + n * self._device.period_us) * 1000) for n in numbers)
        parts = []
        for column, template in self._templates:
            values = ",".join(str(column.value(n)).lower() for n in numbers)
            parts.append(template.replace(FILL, values if size == 1 else f"[{values}]"))
        body = f'"time":{times},"values"' if size == 1 else f'"times":[{times}],"columns"'
        channels = self._channels if with_channels else ""
        return f'{{"seq":{seq},{body}:{{{",".join(parts)}}},"channels":{{{channels}}},"sent":{sent_ns}}}'


def mission(config: Mapping[str, Any], factor: float = 1.0, *, first_id: int = 3_000_000_001, name: str = "q") -> list[Device]:
    """The four devices of config.toml. `factor` changes each sampling rate. A period is a whole number of microseconds."""
    devices = []
    for number, part in enumerate(("low_speed", "fast_pressure", "housekeeping", "valve_controller")):
        spec = config[part]
        prefix = f"{name}{number}"
        columns = [Column(prefix, spec["channels"], "state" if "events" in spec else "number")]
        if "events" in spec:
            columns.append(Column(f"{prefix}_event", spec["events"], "event"))
        commands = tuple(f"{prefix}_command_{index}" for index in range(spec.get("commands", 0)))
        period_us = max(1, round(1e6 / (spec["rate_hz"] * factor)))
        devices.append(Device(first_id + number, period_us, spec["samples_per_frame"], tuple(columns), commands))
    return devices


def rate(devices: Sequence[Device]) -> float:
    return sum(device.samples_per_second for device in devices)


def starting_at(devices: Sequence[Device], start: float) -> list[Device]:
    """The same devices with their first sample at a whole second."""
    return [replace(device, start_us=int(start) * 1_000_000) for device in devices]


def watched(devices: Sequence[Device], channels: int) -> list[str]:
    """Channels for one viewer: an even selection over all devices."""
    keys = [key for device in devices for column in device.columns for key in column.keys()]
    return [keys[index * len(keys) // channels] for index in range(min(channels, len(keys)))]
