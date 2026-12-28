"""The client that connects a device to the Praxis API."""

import json
import logging
import math
import os
import re
import secrets
import threading
import time
from collections import deque
from collections.abc import Callable
from typing import NamedTuple

from websockets.exceptions import WebSocketException
from websockets.sync.client import ClientConnection, connect

from device.rules import (
    CHANNEL_KEY,
    DEVICE_ID,
    LEVELS,
    MAX_EVENT_TEXT_LENGTH,
    MAX_FRAME_CHARS,
    MAX_SYSTEM_LENGTH,
    MAX_TEXT_LENGTH,
    MAX_UNIT_LENGTH,
    PRIORITIES,
)

logger = logging.getLogger(__name__)

type Value = float | bool | str | None

# ponytail: kept in memory, so stopping the device loses what was not stored yet. Write it to disk if that ever matters.
MAX_FRAMES = 100_000
HEARTBEAT_SECONDS = 1  # the API disconnects a device that is silent for 5 seconds
TIMEOUT_SECONDS = 5
RETRY_SECONDS = 1
MIN_TIMESTAMP_NS = 10**17  # in 1973. Smaller numbers are in another unit, or count from when the hardware was turned on.


class Command(NamedTuple):
    id: str
    name: str
    value: Value
    priority: str
    deadline: float  # by the monotonic clock of this computer. After this it must not start anymore.


class Device:
    """Sends channels to the Praxis API: create them, then push their values. Can also receive commands.

    The connection is kept open in the background. Values are kept until the API has stored them, also while it is offline.
    """

    def __init__(
        self,
        device_id: int,
        url: str = "ws://127.0.0.1:8000/api/v1/ws/ingest",
        *,
        key: str | None = None,
        on_connection_lost: Callable[[], None] | None = None,
    ):
        """`device_id` is shown next to the device in Praxis.

        `key` proves to the API that this program may connect devices. All of its devices can use the same one. Without it, the environment variable PRAXIS_API_KEY is used, so that
        the key does not have to be in the code.

        `on_connection_lost` is called when nobody can send commands anymore, to put the hardware in a safe state. The device
        only connects again once it has returned, so that no new command can arrive in the meantime.
        """
        if not re.fullmatch(DEVICE_ID, str(device_id)):
            raise ValueError(f"{device_id!r} is not a device ID, which has 10 digits")
        self._on_connection_lost = on_connection_lost
        self._types: dict[str, type] = {}
        self._definitions: dict[str, dict[str, object]] = {}
        self._new_channels: dict[str, dict[str, object]] = {}  # sent along with the next frame
        self._defined_at = -1  # the number of the last frame that has all definitions
        self._frames: deque[tuple[int, str]] = deque()  # not stored by the API yet
        self._sent = 0  # how many of those were sent over the current connection
        self._next_seq = 0
        self._messages = 0  # how many were sent over the current connection
        self._sent_at: deque[float] = deque(maxlen=MAX_FRAMES)  # when the last ones of those were sent, by the monotonic clock
        self._last_time = 0  # Unix nanoseconds of the last push without a timestamp
        self._commands: dict[str, tuple[type, Callable]] = {}
        self._outbox: deque[str] = deque()  # messages about commands, only for the current connection
        self._waiting: list[Command] = []  # received over the current connection, but not started yet
        self._changed = threading.Condition()  # guards everything above
        # Different every time the program starts, so that the API can tell frames that got lost from a new start.
        url = f"{url}/{device_id}?session={secrets.token_hex(8)}"
        key = key or os.getenv("PRAXIS_API_KEY")
        headers = {"Authorization": f"Bearer {key}"} if key else {}
        threading.Thread(target=self._run, args=(url, headers), daemon=True).start()

    def create_channel(self, name: str, unit: str = "", type: type[float | int | bool | str] = float) -> None:
        """Defines a channel. It has this name everywhere: in the database and on every screen."""
        _check_text(unit, MAX_UNIT_LENGTH)
        self._define(name, type, {"unit": unit, "type": type.__name__})

    def create_event(self, name: str, *, system: str, text: str, level: str = "info") -> None:
        """Defines a bool channel that is True for as long as something lasts, such as a pressure that is too high.

        Praxis lists the event in the tab of its system, such as "Propulsion". Several devices can write to the same system,
        each with channels of its own. `level` is "info", "warning" or "critical". The last two are alerts.
        """
        if level not in LEVELS:
            raise ValueError(f"{name}: level has to be one of: {', '.join(LEVELS)}")
        if not system or not text:
            raise ValueError(f"{name}: an event needs a system and a text")
        _check_text(system, MAX_SYSTEM_LENGTH)
        _check_text(text, MAX_EVENT_TEXT_LENGTH)
        self._define(name, bool, {"type": "bool", "event": {"system": system, "level": level, "text": text}})

    def _define(self, name: str, type: type, definition: dict[str, object]) -> None:
        _check_definition(name, type)
        with self._changed:
            if name in self._commands:
                raise ValueError(f"{name!r} is already a command")
            self._types[name] = type
            self._definitions[name] = self._new_channels[name] = definition

    def register_command(self, name: str, *, type: type[float | int | bool | str], handler: Callable) -> None:
        """Lets Praxis call `handler(value)`. The command fails when it raises, and succeeds when it returns.

        Handlers run one at a time, the ones with high priority first. Critical commands do not wait for the others: they
        have a thread of their own, so their handlers run while another one is still busy. The priority is set in Praxis.
        Success only means that the handler returned: push a channel to report what the hardware really does.
        """
        _check_definition(name, type)
        with self._changed:
            if name in self._types or name in self._commands:
                raise ValueError(f"{name!r} already exists")
            if not self._commands:
                for priorities in (PRIORITIES[:1], PRIORITIES[1:]):
                    threading.Thread(target=self._run_commands, args=(priorities,), daemon=True).start()
            self._commands[name] = (type, handler)
            self._outbox.append(self._announcement())
            self._changed.notify_all()

    def push(self, values: dict[str, Value], *, timestamp_ns: int | None = None) -> None:
        """Sends what was measured. Never waits. None or NaN means that there is no valid reading.

        `timestamp_ns` is when that was, in Unix nanoseconds. Without it, the values were measured just now. Pass it when the
        hardware measures by itself and returns several readings at once. Push the readings of a channel from old to new.
        """
        if timestamp_ns is not None:
            _check_timestamp(timestamp_ns)
        now = time.time_ns()
        checked = {name: self._check(name, value) for name, value in values.items()}
        with self._changed:
            if timestamp_ns is None:
                # Praxis stores whole microseconds, and one value of a channel for each. After a real clock change the new time counts.
                if self._last_time - 1_000_000 < now < self._last_time + 1000:
                    now = self._last_time + 1000
                self._last_time = timestamp_ns = now
            self._add_frame(timestamp_ns, checked, self._new_channels)
            self._new_channels = {}
            self._changed.notify_all()

    def _add_frame(self, time_ns: int, values: dict[str, Value], channels: dict[str, dict[str, object]]) -> None:
        """Keeps a frame until the API has stored it. One that is too big for the API becomes two frames with the same time."""
        message = json.dumps({"seq": self._next_seq, "time": time_ns, "values": values, "channels": channels})
        if len(message) > MAX_FRAME_CHARS:
            for half in (0, 1):
                self._add_frame(time_ns, dict(list(values.items())[half::2]), dict(list(channels.items())[half::2]))
            return
        self._frames.append((self._next_seq, message))
        self._next_seq += 1
        if len(self._frames) > MAX_FRAMES:
            self._frames.popleft()
            self._sent = max(0, self._sent - 1)
            if self._next_seq % 1000 == 0:
                logger.error("The API has been unavailable for too long: losing the oldest values")

    def _check(self, name: str, value: Value) -> Value:
        if name not in self._types:
            raise ValueError(f"{name!r} does not exist, use create_channel first")
        expected = self._types[name]
        if value is None or (isinstance(value, float) and not math.isfinite(value)):
            return None
        if not _has_type(value, expected):
            raise TypeError(f"{name} is a {expected.__name__} channel, but got {value!r}")
        if isinstance(value, str):
            _check_text(value, MAX_TEXT_LENGTH)
        if expected is int and abs(value) >= 2**53:
            raise ValueError(f"{name}: {value} is too big to be stored exactly")
        return value

    def _announcement(self) -> str:
        return json.dumps({"commands": {name: {"type": type.__name__} for name, (type, _) in self._commands.items()}})

    def _run_commands(self, priorities: tuple[str, ...]) -> None:
        """Runs in its own thread, so that a slow handler does not hold up the connection."""
        while True:
            with self._changed:
                while not (command := self._next_command(priorities)):
                    self._changed.wait()
                outbox = self._outbox  # the result belongs to this connection, also when it is replaced in the meantime
            error = self._execute(command.name, command.value)
            with self._changed:
                outbox.append(_result(command, error))
                self._changed.notify_all()

    def _next_command(self, priorities: tuple[str, ...]) -> Command | None:
        self._refuse_late_commands()
        mine = [command for command in self._waiting if command.priority in priorities]
        if not mine:
            return None
        command = min(mine, key=lambda command: PRIORITIES.index(command.priority))  # the oldest of the highest priority
        self._waiting.remove(command)
        return command

    def _refuse_late_commands(self) -> None:
        """Whoever sent them has given up by then, so running them later would be a surprise."""
        now = time.monotonic()
        for command in [command for command in self._waiting if command.deadline <= now]:
            self._waiting.remove(command)
            self._outbox.append(_result(command, "The device was busy with another command, so this one did not run"))
            logger.warning("Refused command %s: it waited too long", command.name)

    def _execute(self, name: str, value: Value) -> str | None:
        """Returns what went wrong, or None."""
        try:
            if name not in self._commands:
                raise ValueError(f"{name!r} is not a command of this device")
            expected, handler = self._commands[name]
            if not _has_type(value, expected):
                raise TypeError(f"{name} is a {expected.__name__} command, but got {value!r}")
            handler(expected(value))
        except Exception as error:
            logger.exception("Command %s failed", name)
            return (str(error) or type(error).__name__)[:500]
        return None

    # Everything below runs in the background thread.

    def _run(self, url: str, headers: dict[str, str]) -> None:
        while True:
            was_connected = False
            try:
                # Values from before this connection are stored, but not shown as live.
                with connect(
                    f"{url}&live_from={self._next_seq}",
                    additional_headers=headers,
                    open_timeout=TIMEOUT_SECONDS,
                    ping_interval=TIMEOUT_SECONDS,
                    ping_timeout=TIMEOUT_SECONDS,
                    close_timeout=1,
                ) as socket:
                    logger.info("Connected")
                    was_connected = True
                    with self._changed:
                        self._sent = 0
                        self._messages = 0
                        self._sent_at.clear()
                        self._define_again()
                        self._outbox = deque([self._announcement()] if self._commands else [])
                    reader = threading.Thread(target=self._read, args=(socket,), daemon=True)
                    reader.start()
                    try:
                        while True:
                            message = self._next_message()
                            with self._changed:
                                self._messages += 1
                                self._sent_at.append(time.monotonic())  # before sending, because that can take long
                            socket.send(message)
                    finally:
                        socket.close()
                        reader.join()  # nothing of this connection may arrive during the next one
            except (OSError, WebSocketException) as error:
                logger.warning("Not connected: %s", error)
            with self._changed:
                for command in self._waiting:
                    logger.warning("Dropped command %s: its connection was lost before it started", command.name)
                self._waiting.clear()
                self._outbox = deque()
            if was_connected and self._on_connection_lost:
                try:
                    self._on_connection_lost()
                except Exception:
                    logger.exception("on_connection_lost failed, so the hardware may not be in a safe state")
            time.sleep(RETRY_SECONDS)

    def _define_again(self) -> None:
        """The API forgets the types of channels when it restarts, so it gets all definitions on every connection."""
        oldest = self._frames[0][0] if self._frames else self._next_seq
        if self._defined_at < oldest:  # otherwise a frame that has them is still waiting, and is sent again anyway
            self._new_channels = dict(self._definitions)
            self._defined_at = self._next_seq

    def _deadline(self, command: dict) -> float:
        """When a command must not start anymore, by the monotonic clock of this computer.

        The clocks of the API and the device may differ, and the network can deliver a command late. So the API tells which
        message was the last one it had received, and how long before the command. Only this device knows when it sent that one.
        """
        after = command.get("after", {"messages": 0, "ms": 0})  # an older API does not tell, so its commands never run
        index = after["messages"] - 1 - (self._messages - len(self._sent_at))
        if not 0 <= index < len(self._sent_at):
            return -math.inf
        return self._sent_at[index] + after["ms"] / 1000 + command["start_within"]

    def _next_message(self) -> str:
        with self._changed:
            self._changed.wait_for(lambda: self._outbox or self._sent < len(self._frames), HEARTBEAT_SECONDS)
            self._refuse_late_commands()  # here as well, because a busy handler must not hold up the answer
            if self._outbox:
                return self._outbox.popleft()
            nothing_new = self._sent == len(self._frames)
        if nothing_new:
            self.push({})  # shows the API that the device is still there
        with self._changed:
            self._sent += 1
            return self._frames[self._sent - 1][1]

    def _read(self, socket: ClientConnection) -> None:
        """Runs in its own thread, so that a command never waits for what is being sent."""
        try:
            for message in socket:
                self._receive(json.loads(message))
        except WebSocketException:
            pass  # sending fails as well, which is where it is handled
        finally:
            socket.close()

    def _receive(self, answer: dict) -> None:
        if "error" in answer:
            logger.error("The API rejected a message: %s", answer["error"])
        elif "command" in answer:
            fields = answer["command"]
            with self._changed:
                command = Command(fields["id"], fields["name"], fields["value"], fields["priority"], self._deadline(fields))
                if command.deadline > time.monotonic():
                    self._waiting.append(command)
                else:
                    self._outbox.append(_result(command, "The command arrived too late, so it did not run"))
                    logger.warning("Refused command %s: it arrived too late", command.name)
                self._changed.notify_all()
        else:
            with self._changed:
                while self._frames and self._frames[0][0] <= answer["ack"]:
                    self._frames.popleft()
                    self._sent -= 1


def _result(command: Command, error: str | None) -> str:
    return json.dumps({"result": {"id": command.id, "ok": error is None, "error": error}})


def _check_definition(name: str, type: type) -> None:
    if not re.fullmatch(CHANNEL_KEY, name):
        raise ValueError(f"{name!r} can only contain letters, numbers and underscores, and at most 128 of them")
    if type not in (float, int, bool, str):
        raise ValueError(f"{name}: type has to be float, int, bool or str")


def _check_timestamp(timestamp_ns: int) -> None:
    """Samples with a wrong time cannot be repaired later."""
    if not _has_type(timestamp_ns, int):
        raise TypeError(f"timestamp_ns has to be an int, but got {timestamp_ns!r}")
    if not MIN_TIMESTAMP_NS <= timestamp_ns < 2**63:
        raise ValueError(f"{timestamp_ns} is not a time in Unix nanoseconds, such as time.time_ns()")


def _check_text(text: str, max_length: int) -> None:
    """The API refuses a whole frame when one text in it is not valid."""
    if len(text) > max_length or re.search("[\x00\ud800-\udfff]", text):
        raise ValueError(f"{text[:50]!r} is not valid: a text here has at most {max_length} characters, and no NUL or broken Unicode characters")


def _has_type(value: Value, expected: type) -> bool:
    # In Python True is also an int, and an int is fine where a float is expected.
    accepted = (float, int) if expected is float else expected
    return isinstance(value, accepted) and isinstance(value, bool) == (expected is bool)
