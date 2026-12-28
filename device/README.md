# Praxis device library

The `device` package is a Python client that streams telemetry, publishes events, and handles commands for Praxis. It requires Python 3.13 or newer and depends only on `websockets`.

## Setup

Add `device` as an editable dependency in another local uv project, such as `simulator`:

```bash
cd simulator
uv add --editable ../device
```

`main.py` is a simulated device with five numeric channels and a lamp. Copy it to start a device of your own, and run the copy the same way:

```bash
cd device
uv run main.py
```

## Quick start

Log in to Praxis as `admin`, create an API key in Settings, and set it as `PRAXIS_API_KEY`. One key is enough for every device that this computer connects. The [API README](../api/README.md#access) explains keys.

Save this script and run it while the Praxis API is running on localhost:

```python
import logging
import math
import time

from device import Device

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")

device = Device(2000000001)
device.create_channel("tank_pressure", unit="bar", type=float)
device.create_channel("valve_open", type=bool)
device.create_channel("phase", type=str)

while True:
    t = time.monotonic()
    device.push(
        {
            "tank_pressure": 4.0 + 0.5 * math.sin(t),
            "valve_open": True,
            "phase": "PRESSURIZING",
        }
    )
    time.sleep(0.05)
```

`Device` opens a background daemon thread immediately when you construct it. The thread connects to the API and reconnects automatically after any disconnect.

`Device` accepts four arguments:

```python
Device(
    device_id: int,
    url: str = "ws://127.0.0.1:8000/api/v1/ws/ingest",
    *,
    key: str | None = None,
    on_connection_lost: Callable[[], None] | None = None,
)
```

- `device_id` is a 10-digit integer that does not start with `0`. Create a device in the Devices tree in Praxis to get a generated ID between `2000000000` and `9999999999`. You may also pick an unused 10-digit ID. The API then adds the device on its first connection. Praxis never generates an ID that starts with `1`, so the simulators can use those.
- `url` is the base WebSocket ingest address without a trailing slash or device ID. Use `wss://` outside your own network, because `ws://` sends the key without encryption. `Device` appends `/{device_id}` and query parameters for session tracking.
- `key` proves to the API that this program may connect devices. The default is the environment variable `PRAXIS_API_KEY`. Without a valid key, `Device` logs `HTTP 401` and tries again every second.
- `on_connection_lost` is an optional zero-argument callback that puts hardware into a safe state after an established connection drops.

## Channels and pushing values

Define every channel before you push values for it:

```python
device.create_channel(
    name: str,
    unit: str = "",
    type: type[float | int | bool | str] = float,
) -> None
```

Push a snapshot of current measurements as a dictionary:

```python
device.push(
    values: dict[str, float | int | bool | str | None],
    *,
    timestamp_ns: int | None = None,
) -> None
```

This example shows all four supported types and missing readings:

```python
device.create_channel("chamber_p", unit="bar", type=float)
device.create_channel("cycle_count", type=int)
device.create_channel("igniter_armed", type=bool)
device.create_channel("mode", type=str)

device.push(
    {
        "chamber_p": 12.4,
        "cycle_count": 3,
        "igniter_armed": False,
        "mode": "IDLE",
    }
)

# Pass None or NaN when a sensor reading is invalid.
device.push({"chamber_p": float("nan"), "mode": None})
```

### Timestamps from the hardware

`push` uses the clock of the computer when you leave out `timestamp_ns`. That is right for a sensor that you read once per loop.

Data acquisition cards measure by themselves and return many readings at once. Pass the time of each reading, or all of them get the time of the call:

```python
PERIOD_NS = 1_000_000  # the card measures 1000 times per second

start_ns = time.time_ns()  # when the card starts to measure
count = 0
while True:
    for pressure in card.read(100):  # waits for the next 100 readings
        device.push({"chamber_p": pressure}, timestamp_ns=start_ns + count * PERIOD_NS)
        count += 1
```

- `timestamp_ns` is an `int` in Unix nanoseconds, like `time.time_ns()`. Convert a NumPy integer with `int()`.
- `Device` raises `ValueError` for a time before 1973. Such a number is in another unit, or counts from when the hardware was turned on. Add the time when the hardware started.
- `Device` never changes this time. The API stores whole microseconds, and ignores a second value of a channel in the same microsecond.
- Push the readings of a channel from old to new. The web client shows the last one that arrived as the current value.
- The clock of a card drifts away from the clock of the computer. A difference of 50 parts per million is 180 ms after an hour. Praxis raises an alert at 1 second.

### Rules

These rules apply to channels and values:

- Every channel keeps the exact name and unit that you pass to `create_channel` in both the database and the web client.
- Pushing an undefined channel raises `ValueError`.
- Pushing a value with the wrong Python type raises `TypeError`. A `float` channel accepts both `float` and `int` values. `Device` rejects `bool` values on both `float` and `int` channels.
- `Device` converts `None`, `float("nan")`, `float("inf")`, and `float("-inf")` to missing values. The web client displays missing values as `--`.
- `push` never blocks on the network. It validates all inputs immediately and appends the JSON frame to an in-memory queue.
- Each `Device` keeps up to `100_000` unconfirmed frames in memory. When the queue exceeds `100_000` frames, `Device` drops the oldest frames and logs an error every 1000 pushes. When the connection returns, the API detects skipped sequence numbers and records them in the `telemetry_gap` table.
- The API stores frames queued while offline after reconnect. The web client does not show those backlog frames as live values. Stopping the Python process discards any unconfirmed frames still in memory.
- If a serialized frame exceeds `1_000_000` characters, `Device` splits it into smaller frames that share the same timestamp.
- The API stores timestamps in whole microseconds with one value per channel per microsecond. When two `push` calls without `timestamp_ns` occur within the same microsecond, `Device` advances the second timestamp by 1 microsecond so neither sample overwrites the other.
- Only one connected device may send values for a given channel name at a time. The API rejects duplicate channel values from a second connected device and returns an error message.

## Events and alerts

An event is a `bool` channel with metadata for the event bar in the web client:

```python
device.create_event(
    name: str,
    *,
    system: str,
    text: str,
    level: str = "info",
) -> None
```

Push `True` while the condition holds and `False` when the condition clears. Push `None` when the sensor has no valid reading so the event stays in its current state.

Use a lower threshold to clear an alert than to raise it so sensor noise does not trigger repeated events:

```python
device.create_event(
    "lox_overpressure",
    system="Propulsion",
    level="critical",
    text="LOX tank pressure exceeded 2.5 bar(a)",
)

overpressure = False

while True:
    pressure = read_pressure()
    if pressure is None:
        device.push({"lox_overpressure": None})
    else:
        if pressure > 2.5:
            overpressure = True
        elif pressure < 2.3:
            overpressure = False
        device.push({"lox_overpressure": overpressure})
    time.sleep(0.05)
```

These rules apply to events:

- `level` accepts `"info"`, `"warning"`, or `"critical"`. The `"warning"` and `"critical"` levels count as active alerts in the event bar.
- `system` selects the tab in the event bar. Multiple devices may publish to the same tab if they use the exact same `system` string and distinct channel names.
- Events follow the same offline buffering and reconnect rules as regular channels.

## Commands

Register a command handler so Praxis can invoke your code with a typed value:

```python
device.register_command(
    name: str,
    *,
    type: type[float | int | bool | str],
    handler: Callable,
) -> None
```

This example registers a normal valve command and a critical abort pattern, protects shared state with a lock, and reports real state through a matching telemetry channel:

```python
import threading
import time

from device import Device

state_lock = threading.Lock()
abort_flag = threading.Event()
valve_open = False


def set_valve(open_cmd: bool) -> None:
    global valve_open
    if open_cmd and abort_flag.is_set():
        raise RuntimeError("Cannot open valve while abort is active")
    with state_lock:
        valve_open = open_cmd


def handle_abort(active: bool) -> None:
    global valve_open
    if active:
        abort_flag.set()
        with state_lock:
            valve_open = False
    else:
        abort_flag.clear()


device = Device(2000000001)
device.create_channel("main_valve_state", type=bool)
device.create_channel("abort_state", type=bool)
device.register_command("main_valve_cmd", type=bool, handler=set_valve)
device.register_command("abort_cmd", type=bool, handler=handle_abort)

while True:
    with state_lock:
        current_valve = valve_open
    device.push(
        {
            "main_valve_state": current_valve,
            "abort_state": abort_flag.is_set(),
        }
    )
    time.sleep(0.05)
```

These rules apply to commands:

- Returning from `handler` reports `succeeded`. Raising any exception reports `failed` and sends the exception text, truncated to 500 characters, back to Praxis.
- Command success only confirms that the Python handler returned. Push a telemetry channel to report actual hardware state. The web client pairs a command named `x_cmd` with a channel named `x_state`.
- A command name cannot match any existing channel, event, or command name on the same `Device`.
- Calling `register_command` starts two daemon worker threads on the first registration. One thread runs `"critical"` commands. The second thread runs `"high"` and `"normal"` commands one at a time and starts `"high"` commands before `"normal"` commands.
- You configure command priority on the command node in the Praxis Channels tree.
- A `"critical"` command runs immediately on its own thread even while a `"high"` or `"normal"` handler is busy. It does not interrupt the running handler or clear queued commands. Long handlers must check a shared abort flag and lock shared state.
- The API sets a 3-second start deadline on every command and waits up to 5 seconds for a result. `Device` computes deadlines using its local monotonic clock and the API message counter so clock skew between hosts does not affect refusal timing.
- `Device` refuses any command that cannot start within its deadline and never runs it.
- `Device` discards any queued command that has not started when the connection drops. `Device` does not send a result from a handler that was already running during a disconnect over the next connection.
- Multiple devices may register the same command name, such as `abort_cmd`. Praxis sends the command to all connected devices that registered it at the same time. Give each device its own state channel name.

## Connection loss and safe state

Pass `on_connection_lost` to put actuators in a safe state whenever the connection to Praxis breaks:

```python
def make_safe() -> None:
    close_all_valves()


device = Device(2000000001, on_connection_lost=make_safe)
```

These rules apply when the connection is lost:

- `Device` calls `on_connection_lost` after an established connection closes, including when the API restarts.
- `Device` does not call `on_connection_lost` if the initial connection never succeeded. Start your hardware in a safe state before creating `Device`.
- `Device` waits for `on_connection_lost` to return before opening the next connection. No new commands arrive while it runs, although a command handler that started before the disconnect continues running beside it.
- If `on_connection_lost` raises an exception, `Device` logs the traceback and still retries the connection after 1 second.
- `Device` sends a heartbeat frame after 1 second of inactivity, and the API closes a connection after 5 seconds of silence. A silent network break without a TCP close message takes up to 10 seconds to detect. Hardware that requires faster fault shutdown must enforce its own local watchdog.

## Validation limits and timing constants

The API generates `device/src/device/rules.py` from `api/src/rules.rs` so both codebases enforce the same limits.

| Setting | Value | Notes |
| --- | --- | --- |
| `device_id` | 10 digits, `1000000000` to `9999999999` | The value must match `^[1-9][0-9]{9}$`. |
| Channel or command name | 1 to 128 characters | The value must match `^[A-Za-z0-9_]{1,128}$`. |
| Channel `unit` | 0 to 32 characters | `Device` rejects NUL and UTF-16 surrogate characters. |
| `str` channel value | 0 to 1024 characters | `Device` rejects NUL and UTF-16 surrogate characters. |
| `int` channel value | Absolute value below `2**53` | The exact integer limit is `9_007_199_254_740_991`. |
| Event `system` | 1 to 32 characters | The value must be non-empty without NUL or surrogate characters. |
| Event `text` | 1 to 200 characters | The value must be non-empty without NUL or surrogate characters. |
| Event `level` | `"info"`, `"warning"`, `"critical"` | Values above `"info"` count as alerts. |
| Command priority | `"critical"`, `"high"`, `"normal"` | You configure priority in the Praxis Channels tree. |
| Maximum frame size | `1_000_000` characters | `Device` splits larger pushes into multiple frames. |
| Offline buffer | `100_000` frames | `Device` drops the oldest frames when the queue is full. |
| Heartbeat interval | `1` second | `Device` sends an empty push during idle periods. |
| WebSocket timeout | `5` seconds | `Device` uses 5 seconds for ping interval, ping timeout, and open timeout. |
| Reconnect delay | `1` second | `Device` waits 1 second between connection attempts. |
| Command start deadline | `3` seconds | The API sets this deadline in the `start_within` field. |

## Testing your device

### Test against a local API

1. Start PostgreSQL with TimescaleDB and run the API:

```bash
cd api
cargo run
```

2. Run your Python device script with `logging.basicConfig(level=logging.INFO)` enabled so you see `Connected`, warnings, and rejected messages.
3. Check that your channels are receiving live values:

```bash
curl -c cookies.txt -H "Content-Type: application/json" -H "Origin: http://127.0.0.1:8000" \
  -d '{"name": "alice", "password": "your password"}' http://127.0.0.1:8000/api/v1/login
curl -b cookies.txt http://127.0.0.1:8000/api/v1/channels
```

4. Send a command to your device over HTTP:

```bash
curl -b cookies.txt -X POST http://127.0.0.1:8000/api/v1/commands/main_valve_cmd \
  -H "Content-Type: application/json" \
  -d '{"value": true}'
```

The API returns a JSON response with `outcome` set to `"succeeded"`, `"failed"`, or `"unknown"`, along with `problems` for any device that failed to confirm.

### Run library unit tests without the API

The `device` test suite tests buffering, reconnects, command priorities, deadlines, and safe-state callbacks against an in-process WebSocket server. Run the test suite from the `device` directory:

```bash
cd device
uv run python -m unittest discover -s tests
```

See `tests/test_device.py` for examples of using `websockets.sync.server.serve` to test custom device code without starting PostgreSQL or the Rust API.
