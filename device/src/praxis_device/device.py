import json
import logging
import math
import os
import re
import threading
import time
from collections import deque
from collections.abc import Callable, Mapping, Sequence
from contextlib import suppress
from itertools import pairwise
from pathlib import Path
from typing import Any, NamedTuple, Self

from websockets.exceptions import InvalidStatus, WebSocketException
from websockets.sync.client import ClientConnection, connect

from praxis_device.buffer import Buffer
from praxis_device.rules import (
    CHANNEL_KEY,
    DEVICE_ID,
    LEVELS,
    MAX_BATCH_SPAN_NS,
    MAX_EVENT_TEXT_LENGTH,
    MAX_FRAME_CHARS,
    MAX_SYSTEM_LENGTH,
    MAX_TEXT_LENGTH,
    MAX_UNIT_LENGTH,
    PRIORITIES,
)

logger = logging.getLogger(__name__)

type DataType = float | int | bool | str
type Value = float | bool | str | None

MAX_SENT_TIMES = 100_000
HEARTBEAT_SECONDS = 1
TIMEOUT_SECONDS = 5
RETRY_SECONDS = 1
MIN_TIMESTAMP_NS = 10**17


class Command(NamedTuple):
    id: str
    name: str
    value: Value
    priority: str
    deadline: float


class Device:
    """Connects hardware to Praxis: create channels, events and commands, then push values.

    `device_id` has 10 digits. `api_key` comes from the environment variable PRAXIS_API_KEY if you leave it out.

    `on_connection_lost` puts the hardware in a safe state. It runs when the connection is lost or closed. It runs again if a
    command was still busy at that moment, as soon as that command ends.

    Values wait in memory until the API has stored them. With `buffer_folder`, or the environment variable
    PRAXIS_BUFFER_FOLDER, they wait in a file, so that they are still sent after a crash.
    """

    def __init__(
        self,
        device_id: int,
        url: str = "ws://127.0.0.1:8000/api/v1/ws/ingest",
        *,
        api_key: str | None = None,
        on_connection_lost: Callable[[], None] | None = None,
        buffer_folder: str | Path | None = None,
    ) -> None:
        if not re.fullmatch(DEVICE_ID, str(device_id)):
            raise ValueError(f"{device_id!r} is not a device ID, which has 10 digits")
        self._on_connection_lost = on_connection_lost
        self._types: dict[str, type[DataType]] = {}
        self._definitions: dict[str, dict[str, object]] = {}
        self._new_channels: dict[str, dict[str, object]] = {}
        self._defined_at = -1
        buffer_folder = buffer_folder or os.getenv("PRAXIS_BUFFER_FOLDER")
        self._buffer = Buffer(Path(buffer_folder) / f"{device_id}.db" if buffer_folder else None)
        self._sent = -1
        self._messages = 0
        self._sent_at: deque[float] = deque(maxlen=MAX_SENT_TIMES)
        self._last_time = 0
        self._last_wall = 0
        self._commands: dict[str, tuple[type[DataType], Callable[[Any], object]]] = {}
        self._announce_commands = False
        self._resend_definitions = False
        self._outbox: deque[str] = deque()
        self._waiting: list[Command] = []
        self._workers: list[threading.Thread] = []
        self._is_connected = False
        self._reader_closed = False
        self._socket: ClientConnection | None = None
        self._last_error: str | None = None
        self._closed = False
        self._buffer_closed = False
        self._changed = threading.Condition()
        self._safety = threading.Lock()
        url = f"{url.rstrip('/')}/{device_id}?session={self._buffer.session}"
        raw_key = api_key if api_key is not None else os.getenv("PRAXIS_API_KEY")
        cleaned_key = raw_key.strip() if raw_key is not None else ""
        if any(ord(char) < 32 or ord(char) == 127 for char in cleaned_key):
            raise ValueError("api_key cannot contain control characters")
        headers = {"Authorization": f"Bearer {cleaned_key}"} if cleaned_key else {}
        self._connection = threading.Thread(target=self._run, args=(url, headers), daemon=True)
        self._connection.start()

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def close(self, timeout: float = TIMEOUT_SECONDS) -> None:
        """Waits until the API has stored everything, disconnects, and runs `on_connection_lost`. `with` does this for you.

        After `timeout` seconds it stops waiting, and logs how many frames the API did not confirm.
        """
        with self._changed:
            if not self._closed:
                last = self._buffer.next_seq - 1
                if not self._changed.wait_for(lambda: self._closed or self._oldest() > last, timeout):
                    logger.error("Closed before the API confirmed the last %d frames", len(self._buffer))
            self._closed = True
            self._is_connected = False
            socket = self._socket
            self._changed.notify_all()
        if socket is not None:
            with suppress(Exception):
                socket.close()
        if self._connection is not threading.current_thread():
            self._connection.join(max(timeout, 0.5))
        for worker in self._workers:
            if worker is not threading.current_thread():
                worker.join(timeout)
                if worker.is_alive():
                    logger.error("A command is still busy after close, so the hardware may not be in a safe state")
        with self._changed:
            if not self._buffer_closed and not self._connection.is_alive():
                self._buffer_closed = True
                self._buffer.close()

    @property
    def is_connected(self) -> bool:
        """Whether the API is connected right now."""
        return self._is_connected

    @property
    def last_error(self) -> str | None:
        """The last thing that went wrong with the API since it connected, or why it is not connected."""
        return self._last_error

    def wait_until_connected(self, timeout: float = TIMEOUT_SECONDS) -> None:
        """Raises ConnectionError with the reason when the API is not connected after `timeout` seconds."""
        with self._changed:
            self._changed.wait_for(lambda: self._is_connected or self._closed, timeout)
            if not self._is_connected:
                raise ConnectionError(self._last_error or ("The device is closed" if self._closed else "The API did not answer in time"))

    def create_channel(self, name: str, *, unit: str = "", data_type: type[float | int | bool | str] = float) -> None:
        """Defines a channel. It has this name in the database and on every screen."""
        _check_text(unit, MAX_UNIT_LENGTH)
        self._define(name, data_type, {"unit": unit, "type": data_type.__name__})

    def create_event(self, name: str, *, system: str, text: str, level: str = "info") -> None:
        """Defines a bool channel. Push True for as long as the event lasts, and False when it is over.

        `system` is the tab in Praxis. `level` is "info", "warning" or "critical", and the last two are alerts.
        """
        if level not in LEVELS:
            raise ValueError(f"{name}: level has to be one of: {', '.join(LEVELS)}")
        if not system or not text:
            raise ValueError(f"{name}: an event needs a system and a text")
        _check_text(system, MAX_SYSTEM_LENGTH)
        _check_text(text, MAX_EVENT_TEXT_LENGTH)
        self._define(name, bool, {"type": "bool", "event": {"system": system, "level": level, "text": text}})

    def _define(self, name: str, data_type: type[DataType], definition: dict[str, object]) -> None:
        with self._changed:
            self._check_new(name, data_type)
            self._types[name] = data_type
            self._definitions[name] = self._new_channels[name] = definition

    def create_command[T: (float, int, bool, str)](self, name: str, *, data_type: type[T], handler: Callable[[T], object]) -> None:
        """Lets Praxis call `handler(value)`. The command fails when the handler raises an exception.

        Handlers run one at a time, on another thread than yours. Critical commands have a thread of their own, so they also
        run while another handler is busy. Push a channel to show what the hardware really did.
        """
        with self._changed:
            self._check_new(name, data_type)
            if not self._commands:
                for priorities in (PRIORITIES[:1], PRIORITIES[1:]):
                    self._workers.append(threading.Thread(target=self._run_commands, args=(priorities,), daemon=True))
                    self._workers[-1].start()
            self._commands[name] = (data_type, handler)
            self._announce_commands = True
            self._changed.notify_all()

    def _check_new(self, name: str, data_type: type[DataType]) -> None:
        if not re.fullmatch(CHANNEL_KEY, name):
            raise ValueError(f"{name!r} can only contain letters, numbers and underscores, and at most 128 of them")
        if data_type not in (float, int, bool, str):
            raise ValueError(f"{name}: data_type has to be float, int, bool or str")
        if name in self._types or name in self._commands:
            raise ValueError(f"{name!r} already exists")

    def push(self, values: Mapping[str, Value], *, timestamp_ns: int | None = None) -> None:
        """Sends one value per channel. It never waits for the network. None or NaN is a missing reading.

        `timestamp_ns` is the time of the measurement in Unix nanoseconds. Without it, that time is now.
        """
        if timestamp_ns is not None:
            _check_timestamp(timestamp_ns)
        checked = {name: self._check(name, value) for name, value in values.items()}
        with self._changed:
            if self._closed:
                raise RuntimeError("The device is closed")
            if timestamp_ns is None:
                now = time.time_ns()
                if now + 1_000_000 >= self._last_wall and now < self._last_time + 1000:
                    timestamp_ns = self._last_time + 1000
                else:
                    timestamp_ns = now
                self._last_wall = now
                self._last_time = timestamp_ns
            self._add_frame(timestamp_ns, checked, self._new_channels)
            self._new_channels = {}
            self._changed.notify_all()

    def push_batch(self, values: Mapping[str, Sequence[Value]], *, timestamps_ns: Sequence[int]) -> None:
        """Sends many readings at once, for hardware that measures by itself.

        Every channel has one value for each time in `timestamps_ns`. The times are Unix nanoseconds, from old to new and at
        least 1 microsecond apart. For a fixed rate, pass `range(start_ns, start_ns + count * period_ns, period_ns)`.
        """
        times = list(timestamps_ns)
        for time_ns in times:
            _check_timestamp(time_ns)
        if any(later // 1000 <= earlier // 1000 for earlier, later in pairwise(times)):
            raise ValueError("timestamps_ns has to go from old to new, in steps of at least 1 microsecond")
        columns = {name: [self._check(name, value) for value in column] for name, column in values.items()}
        for name, column in columns.items():
            if len(column) != len(times):
                raise ValueError(f"{name} has {len(column)} values for {len(times)} timestamps")
        if not times:
            return
        with self._changed:
            if self._closed:
                raise RuntimeError("The device is closed")
            self._add_batch(times, columns, self._new_channels)
            self._new_channels = {}
            self._changed.notify_all()

    def _add_batch(self, times: list[int], columns: dict[str, list[Value]], channels: dict[str, dict[str, object]]) -> None:
        if len(times) == 1:
            self._add_frame(times[0], {name: column[0] for name, column in columns.items()}, channels)
            return
        if times[-1] - times[0] <= MAX_BATCH_SPAN_NS:
            message = json.dumps({"seq": self._buffer.next_seq, "times": times, "columns": columns, "channels": channels})
            if len(message) <= MAX_FRAME_CHARS:
                self._buffer.add(message)
                return
        half = len(times) // 2
        self._add_batch(times[:half], {name: column[:half] for name, column in columns.items()}, channels)
        self._add_batch(times[half:], {name: column[half:] for name, column in columns.items()}, {})

    def _add_frame(self, time_ns: int, values: dict[str, Value], channels: dict[str, dict[str, object]]) -> None:
        message = json.dumps({"seq": self._buffer.next_seq, "time": time_ns, "values": values, "channels": channels})
        if len(message) > MAX_FRAME_CHARS:
            all_keys = list(dict.fromkeys([*values, *channels]))
            for half in (0, 1):
                subset = all_keys[half::2]
                self._add_frame(
                    time_ns,
                    {key: values[key] for key in subset if key in values},
                    {key: channels[key] for key in subset if key in channels},
                )
            return
        self._buffer.add(message)

    def _oldest(self) -> int:
        frame = self._buffer.next_after(-1)
        return frame[0] if frame else self._buffer.next_seq

    def _check(self, name: str, value: Value) -> Value:
        if name not in self._types:
            raise ValueError(f"{name!r} does not exist, use create_channel first")
        expected = self._types[name]
        if value is None:
            return None
        if not _has_type(value, expected):
            raise TypeError(f"{name} is a {expected.__name__} channel, but got {value!r}")
        if expected is float:
            try:
                as_float = float(value)
            except OverflowError as error:
                raise ValueError(f"{name}: {value} is too big to be stored as a float") from error
            if math.isnan(as_float):
                return None
            if not math.isfinite(as_float):
                raise ValueError(f"{name}: {value!r} is not a finite float")
        if isinstance(value, str):
            _check_text(value, MAX_TEXT_LENGTH)
        if isinstance(value, int) and expected is int and abs(value) >= 2**53:
            raise ValueError(f"{name}: {value} is too big to be stored exactly")
        return value

    def _announcement(self) -> str:
        return json.dumps({"commands": {name: {"type": data_type.__name__} for name, (data_type, _) in self._commands.items()}})

    def _run_commands(self, priorities: Sequence[str]) -> None:
        while True:
            with self._changed:
                while not (command := self._next_command(priorities)):
                    if self._closed:
                        return
                    self._changed.wait()
                outbox = self._outbox
            error = self._execute(command.name, command.value)
            with self._changed:
                outbox.append(_result(command, error))
                is_late = outbox is not self._outbox
                self._changed.notify_all()
            if is_late:
                logger.warning("Command %s ended after its connection was lost", command.name)
                self._make_safe()

    def _make_safe(self) -> None:
        if not self._on_connection_lost:
            return
        with self._safety:
            try:
                self._on_connection_lost()
            except Exception:
                logger.exception("on_connection_lost failed, so the hardware may not be in a safe state")

    def _next_command(self, priorities: Sequence[str]) -> Command | None:
        if self._closed:
            return None
        self._refuse_late_commands()
        command = min(
            (command for command in self._waiting if command.priority in priorities),
            key=lambda command: PRIORITIES.index(command.priority),
            default=None,
        )
        if command is not None:
            self._waiting.remove(command)
        return command

    def _refuse_late_commands(self) -> None:
        now = time.monotonic()
        late = [command for command in self._waiting if command.deadline <= now]
        for command in late:
            self._waiting.remove(command)
            self._outbox.append(_result(command, "The device was busy with another command, so this one did not run"))
            logger.warning("Refused command %s: it waited too long", command.name)
        if late:
            self._changed.notify_all()

    def _execute(self, name: str, value: Value) -> str | None:
        try:
            if name not in self._commands:
                raise ValueError(f"{name!r} is not a command of this device")
            expected, handler = self._commands[name]
            if value is None or not _has_type(value, expected):
                raise TypeError(f"{name} is a {expected.__name__} command, but got {value!r}")
            handler(expected(value))
        except Exception as error:
            logger.exception("Command %s failed", name)
            return (str(error) or type(error).__name__)[:500]
        return None

    def _run(self, url: str, headers: dict[str, str]) -> None:
        while not self._closed:
            was_connected = False
            try:
                with connect(
                    f"{url}&live_from={self._buffer.next_seq}",
                    additional_headers=headers,
                    open_timeout=TIMEOUT_SECONDS,
                    ping_interval=TIMEOUT_SECONDS,
                    ping_timeout=TIMEOUT_SECONDS,
                    close_timeout=1,
                ) as socket:
                    logger.info("Connected")
                    was_connected = True
                    with self._changed:
                        self._socket = socket
                        self._reader_closed = False
                        self._sent = -1
                        self._messages = 0
                        self._sent_at.clear()
                        self._define_again()
                        self._announce_commands = bool(self._commands)
                        self._outbox = deque()
                        self._is_connected = True
                        self._last_error = None
                        self._changed.notify_all()
                    reader = threading.Thread(target=self._read, args=(socket,), daemon=True)
                    reader.start()
                    try:
                        while message := self._next_message():
                            with self._changed:
                                self._messages += 1
                                self._sent_at.append(time.monotonic())
                                sent_index = self._messages
                            socket.send(message)
                            with self._changed:
                                pos = sent_index - 1 - (self._messages - len(self._sent_at))
                                if 0 <= pos < len(self._sent_at):
                                    self._sent_at[pos] = time.monotonic()
                    finally:
                        with self._changed:
                            self._socket = None
                        socket.close()
                        reader.join()
            except (OSError, WebSocketException, ValueError) as error:
                is_refused = isinstance(error, InvalidStatus) and error.response.status_code == 401
                self._last_error = "The API does not accept the API key" if is_refused else str(error)
                logger.warning("Not connected: %s", self._last_error)
            with self._changed:
                self._socket = None
                self._is_connected = False
                for command in self._waiting:
                    logger.warning("Dropped command %s: its connection was lost before it started", command.name)
                self._waiting.clear()
                self._outbox = deque()
            if was_connected:
                self._make_safe()
            with self._changed:
                self._changed.wait_for(lambda: self._closed, RETRY_SECONDS)

    def _define_again(self) -> None:
        oldest = self._oldest()
        if self._defined_at < oldest and self._definitions:
            if oldest < self._buffer.next_seq:
                self._resend_definitions = True
            else:
                self._new_channels = dict(self._definitions)
            self._defined_at = oldest

    def _with_definitions(self, message: str) -> str:
        if not self._resend_definitions or not self._definitions:
            return message
        parsed = json.loads(message)
        merged = {**self._definitions, **parsed.get("channels", {})}
        updated = json.dumps({**parsed, "channels": merged})
        if len(updated) <= MAX_FRAME_CHARS:
            self._resend_definitions = False
            return updated
        return message

    def _deadline(self, command: dict[str, Any]) -> float:
        after = command.get("after")
        if not isinstance(after, dict):
            return -math.inf
        messages = after.get("messages")
        ms = after.get("ms")
        start_within = command.get("start_within")
        if (
            not isinstance(messages, int)
            or isinstance(messages, bool)
            or not isinstance(ms, (int, float))
            or isinstance(ms, bool)
            or not isinstance(start_within, (int, float))
            or isinstance(start_within, bool)
        ):
            return -math.inf
        index = messages - 1 - (self._messages - len(self._sent_at))
        if not 0 <= index < len(self._sent_at):
            return -math.inf
        return self._sent_at[index] + float(ms / 1000 + start_within)

    def _next_message(self) -> str | None:
        with self._changed:
            self._changed.wait_for(
                lambda: self._closed
                or self._reader_closed
                or self._announce_commands
                or self._outbox
                or self._sent < self._buffer.next_seq - 1,
                HEARTBEAT_SECONDS,
            )
            if self._closed or self._reader_closed:
                return None
            self._refuse_late_commands()
            if self._announce_commands:
                self._announce_commands = False
                return self._announcement()
            if self._outbox:
                return self._outbox.popleft()
            while not (frame := self._buffer.next_after(self._sent)):
                self.push({})
            self._sent, message = frame
            return _stamp(self._with_definitions(message))

    def _read(self, socket: ClientConnection) -> None:
        try:
            for message in socket:
                try:
                    answer = json.loads(message)
                except (json.JSONDecodeError, TypeError) as error:
                    logger.error("The API sent invalid JSON: %s", error)
                    continue
                self._receive(answer)
        except WebSocketException:
            pass
        finally:
            socket.close()
            with self._changed:
                self._reader_closed = True
                self._changed.notify_all()

    def _receive(self, answer: object) -> None:
        if not isinstance(answer, dict):
            logger.error("The API sent an unexpected message: %r", answer)
            return
        if "error" in answer:
            self._last_error = str(answer["error"])
            logger.error("The API rejected a message: %s", self._last_error)
        elif "command" in answer:
            fields = answer["command"]
            if not isinstance(fields, dict) or not all(isinstance(fields.get(k), str) for k in ("id", "name", "priority")):
                logger.error("The API sent a malformed command: %r", fields)
                return
            with self._changed:
                command = Command(fields["id"], fields["name"], fields.get("value"), fields["priority"], self._deadline(fields))
                if not self._commands:
                    self._outbox.append(_result(command, f"{command.name!r} is not a command of this device"))
                elif command.deadline > time.monotonic():
                    self._waiting.append(command)
                else:
                    self._outbox.append(_result(command, "The command arrived too late, so it did not run"))
                    logger.warning("Refused command %s: it arrived too late", command.name)
                self._changed.notify_all()
        elif "ack" in answer:
            ack = answer["ack"]
            if not isinstance(ack, int) or isinstance(ack, bool):
                logger.error("The API sent an invalid ack: %r", ack)
                return
            with self._changed:
                self._buffer.remove_until(ack)
                self._changed.notify_all()
        else:
            logger.warning("The API sent an unknown message: %r", answer)


def _stamp(message: str) -> str:
    # The API measures the latency with this. A frame that would get too big for the API goes without it.
    stamped = f'{message[:-1]}, "sent": {time.time_ns()}}}'
    return stamped if len(stamped) <= MAX_FRAME_CHARS else message


def _result(command: Command, error: str | None) -> str:
    return json.dumps({"result": {"id": command.id, "ok": error is None, "error": error}})


def _check_timestamp(timestamp_ns: int) -> None:
    if not _has_type(timestamp_ns, int):
        raise TypeError(f"timestamp_ns has to be an int, but got {timestamp_ns!r}")
    if not MIN_TIMESTAMP_NS <= timestamp_ns < 2**63:
        raise ValueError(f"{timestamp_ns} is not a time in Unix nanoseconds, such as time.time_ns()")


def _check_text(text: str, max_length: int) -> None:
    if len(text) > max_length or re.search("[\x00\ud800-\udfff]", text):
        raise ValueError(f"{text[:50]!r} is not valid: a text here has at most {max_length} characters, and no NUL or broken Unicode characters")


def _has_type(value: Value, expected: type[DataType]) -> bool:
    accepted = (float, int) if expected is float else expected
    return isinstance(value, accepted) and isinstance(value, bool) == (expected is bool)
