# Praxis API

The API receives telemetry from devices, stores it in TimescaleDB, relays it to browsers, and passes commands to devices. It uses axum and sqlx. All addresses below start with `/api/v1`.

```bash
cargo run    # http://127.0.0.1:8000, reads DATABASE_URL from .env
```

Set `PRAXIS_API_ADDRESS=0.0.0.0:8000` to accept devices from the network. The API has no login, so only do that on a network that you trust. Run one process, because the API keeps the live values in memory.

## Tests

The Python tests use the API like a device and a browser do. They create temporary databases on the server of `DATABASE_URL`, and remove them.

```bash
cargo clippy --all-targets
cargo test
uv run --project tests --env-file .env python -m unittest discover -s tests
```

## Devices

A device connects to `/ws/ingest/{device_id}`. The [device library](../device/README.md) does everything in this section.

A device ID has 10 digits and never changes. Praxis creates it with the device in the Devices tree. The API adds a device with an unknown ID to the tree.

### Frames

A device sends one JSON frame for each moment:

```json
{"seq": 1, "time": 1767225600000000000, "values": {"tank_p": 3.2}, "channels": {"tank_p": {"unit": "bar", "type": "float"}}}
```

- `time` is in Unix nanoseconds. The API stores whole microseconds, and one value per channel for each.
- `channels` has the channels that the device defined since the last frame. The first new frame after each connection has all of them, because the API forgets the types when it restarts.
- A frame has at most 1,000,000 characters.

The API answers `{"ack": 1}` once it has stored everything up to frame 1. A device keeps the frames without an answer and sends them again. Storing a frame twice has no effect.

The API answers `{"error": "..."}` in two cases:

- **The frame is invalid.** The API skips it and continues with the next one.
- **A value is refused.** The API stores the other values of the frame. It refuses a value of the wrong type, an integer of 2^53 or more, and a channel that another connected device is sending. It reports each channel once per connection.

### Missing frames

A device connects with `?session=`, followed by a text that is different every time its program starts. The API compares the `seq` numbers within a session. When numbers are missing, it logs a warning and adds a record to the table `telemetry_gap`. It does not check devices without a session.

### Channels

The first frame with a new channel adds it to the Channels tree, in a folder named after the device. Users can move, describe and archive a channel, but not rename it.

Every channel is `float`, `int`, `bool` or `str`. The type from the device wins over the type that a user chose. The API guesses the type from the first value when the device sends none.

### Clocks

Samples have the time of the device. Commands have the time of the API. The API measures how far the clock of each device is ahead, and stores it as `offset_ms` in the table `clock_offset`. It adds a record for every connection, and when the offset changes by 100 ms or more. Subtract `offset_ms` from the time of a sample to compare it with a command. The offset includes the delay of the network.

## Events and alerts

An event has the level `info`, `warning` or `critical`. An alert is an event above `info`. It is active until its cause is gone. The table `event` keeps all of them.

A device defines an event as a `bool` channel with `"event": {"system": "Propulsion", "level": "critical", "text": "..."}`. The event lasts while the channel is `true`. Several devices can write to the same system. Archive the channel to remove its event. The API adds events from an offline period later, with the time of the device.

The API raises these events itself, in the system `Praxis`:

| Cause | Level |
| --- | --- |
| A device is not connected. | `critical` |
| The database is not storing telemetry. | `critical` |
| The clock of a device is off by one second or more. | `warning` |
| Frames are missing, or the API refused a value. | `warning`, without a duration |

The API expects every device that ever sent data to be connected. Archive a device that is out of service to end its alerts.

## Commands

A command goes to every device that registered its name, at the same time. The user does not choose a device, so hardware can be replaced without a change to the schematics. Archive the old device, or its commands report that it is not connected.

1. A device sends `{"commands": {"lamp_on_cmd": {"type": "bool"}}}` on every connection. The API adds the command to the Channels tree.
2. A client sends `{"value": true}` to `POST /commands/lamp_on_cmd`.
3. The API sends this message to the device:
   ```json
   {"command": {"id": "6f1c0c52-6c0e-4f0b-9d55-0d6a3f1f7a11", "name": "lamp_on_cmd", "value": true, "priority": "normal", "start_within": 3, "after": {"messages": 57, "ms": 12}}}
   ```
4. The device answers with the same ID: `{"result": {"id": "6f1c0c52-6c0e-4f0b-9d55-0d6a3f1f7a11", "ok": true, "error": null}}`.

A 4xx status means that the API sent nothing. The command is unknown, the value has the wrong type, or no device is connected. Otherwise the response has an `outcome`:

| Outcome | Meaning |
| --- | --- |
| `succeeded` | Every device confirmed that its handler returned. Telemetry such as `lamp_on_state` shows what the hardware did. |
| `failed` | A handler failed, or a device is not connected. |
| `unknown` | A device did not answer within 5 seconds, or lost its connection. |

`problems` lists each device that did not confirm, as `{"device": "Pump A", "text": "not connected"}`.

**Late commands never run.** A device refuses a command that cannot start within `start_within` seconds. `after` says how many messages the API had received on this connection, and how many milliseconds ago the last one arrived. The device knows when it sent that message, so it can measure the age of the command without comparing clocks. The API never sends a command twice.

**Priority** is a setting of the command in the Channels tree. `high` goes before waiting `normal` commands. `critical` does not wait, and runs beside the handler that is busy.

**The history** is in the table `command_log`, with one record for each device. A late answer replaces `unknown`. `sender` is empty, because there is no login.

**Without the database**, commands still work. The API keeps up to 100,000 records in memory and writes them when the database is back. It logs an error for each record above that number. Stopping the API loses the records that are still in memory.

## Browsers

A browser connects to `/ws/live` and sends `{"channels": ["tank_p"]}` to choose its channels. The API accepts connections only from pages that have the address the browser connected to. It sends changes up to 50 times per second:

- `values` and `times` have the newest value of each channel that changed.
- `peaks` has the lowest and highest value since the last message, as `{"tank_p": [[1767225600000, 9.1]]}`. Charts draw them, so a short peak is visible.
- `events` has the newest 100 events, and `systems` has every system. Both arrive on connection and after each change.

## HTTP

| Request | What it does |
| --- | --- |
| `GET /health` | `status` is `degraded` when the database refuses telemetry or does not answer. |
| `GET /nodes` | Lists the nodes of the trees. `tree`, `type` and `archived` filter them. |
| `POST /nodes` | Creates a node. |
| `PATCH /nodes` | Changes several nodes, all or none. |
| `GET /nodes/{id}`, `PATCH /nodes/{id}` | Reads or changes one node. |
| `GET /devices`, `GET /devices/{id}` | Returns the ID and name of devices. |
| `GET /channels` | Lists the channels with their last sample. |
| `GET /channels/{key}/history` | Returns samples, newest first. `start`, `end` and `limit` narrow them. |
| `GET /commands` | Returns the command history, newest first. `key`, `start`, `end` and `limit` narrow it. |
| `POST /commands/{key}` | Sends a command. |

- `step` on the channel history returns only the lowest and highest value in each period of that many seconds.
- `limit` is 1,000 by default and 10,000 at most.
- A `PATCH` with `expected_updated_at` fails with status 409 when someone else changed the node since that time.
- A request has at most 10 MB. The database stops a query after 10 seconds. At most 8 requests for samples run at once.

## Database changes

The API runs the SQL files in `migrations` when it starts. To change a table, add a file with the next number and list it in `MIGRATIONS` in `src/db.rs`. Never change a migration that already ran somewhere.

The table `alembic_version` has the number of the last migration. An earlier Python API created that table and the first five migrations.

## Shared rules

`src/rules.rs` defines the valid data types, priorities, node types and names. The web client and the device library have copies. After a change, write the copies with this command. `cargo test` fails when they differ.

```bash
cargo test write_rules -- --ignored
```

## Code

| File in `src` | What it does |
| --- | --- |
| `main.rs` | Starts and stops the API, and lists the routes. |
| `rules.rs`, `protocol.rs` | Define what is valid, and read the messages of devices. |
| `ingest.rs`, `live.rs` | Handle the WebSocket of a device, and the one of a browser. |
| `hub.rs`, `events.rs`, `catalog.rs` | Keep current values, events, commands and devices in memory. |
| `recorder.rs`, `tree.rs`, `journal.rs` | Write samples, new channels, commands and events to the database in the background. |
| `nodes.rs`, `commands.rs`, `history.rs` | Handle the HTTP requests. |
| `clock.rs`, `watch.rs` | Measure the clocks of devices, and raise the alerts of the API. |
| `db.rs`, `http.rs` | Connect to the database and run migrations, and turn errors into responses. |

`scripts/seed_nodes.py` fills the trees with demo nodes while the API runs:

```bash
uv run --project tests scripts/seed_nodes.py
```
