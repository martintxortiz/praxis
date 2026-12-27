# Praxis

Monorepo containing the Praxis web client, the backend API and the device client.

## Structure

- `/web-client` — Next.js (TypeScript / React) dashboard, workspace explorer, and schematic editor.
- `/api` — Rust backend API (`praxis-api`), with axum and sqlx.
- `/device` — Python client that sends telemetry to the API, with a simulator.

## Telemetry

```
device --/ws/ingest/{device_id}--> API --/ws/live--> Next.js --> browser
                                    |
                                    +--> TimescaleDB (table `sample`)
```

- **Device to API:** one JSON frame for each moment, `{"seq": 1, "time": <Unix ns>, "values": {"tank_p": 3.2}, "channels": {"tank_p": {"unit": "bar", "type": "float"}}}`. `channels` has the channels that the device just defined. After every connect, the next new frame has all of them, because the API forgets the types when it restarts. The API answers `{"ack": 1}` once everything up to that frame is stored. Devices keep and resend what was not confirmed. Storing a frame twice has no effect. Times are stored in whole microseconds, with one value of a channel for each. A frame has at most 1,000,000 characters. The API answers an invalid frame with `{"error": "…"}` and skips it, so that the frames after it still arrive. It also answers `{"error": "…"}` when single values are not stored: a value that does not have the type that the device defined, an integer of 2^53 or more, or a live channel that another connected device is already sending. The other values of that frame are stored, and each channel is reported once per connection.
- **API to web client:** the browser sends the channels it shows, and gets only the values that changed with the time they were measured, up to 50 times per second. For a channel that changed more often it also gets the lowest and highest value in between, as `"peaks": {"tank_p": [[<Unix ms>, 9.1]]}`. Charts draw those, so a short peak is visible live.
- **One address:** the browser only knows the address of the web client. Next.js passes `/api/v1/ws/live`, `/api/v1/commands/{key}` and `/api/v1/channels/{key}/history` on to the API. The API accepts live connections only from pages with the address that the browser connected to.
- **Missing frames:** a device numbers its frames with `seq`, and connects with `?session=<text>`, which is different every time its program starts. When numbers are missing, the API logs a warning and adds a record to the table `telemetry_gap`: the device, how many frames, and the time before and after them. Devices that send no `session` are not checked.
- **Devices:** create one in the Devices tree. It gets an ID of 10 digits that never changes, which it connects with. Its name can be changed at any time. A device that connects with an ID that does not exist yet is added to the tree. `GET /devices` and `GET /devices/{device_id}` return the ID and name.
- **Channels:** devices define them, with their name and unit. New ones are added to the Channels tree in a folder named after the device. Users can move, describe and archive them, but not rename them.
- **Data types:** every channel is `float`, `int`, `bool` or `str`. Users choose it when they create a channel and cannot change it after. The type that a device defines wins. For devices that do not send one it is guessed from the first value.
- **Clocks:** samples have the time of the device, and commands have the time of the API. The API measures how far the clock of each device is ahead, and stores it in the table `clock_offset` on every connection and when it changes by 100 ms or more. Subtract `offset_ms` from the time of a sample to compare it with a command. The API logs a warning when a clock is off by a second or more. The offset includes the delay of the network.
- **`--` on screen** means there is no value: none was received yet, or the device reported an invalid reading.
- **A red ring** means that the value is stale: there was no new one for 5 seconds, or for the time in "Stale after" in the properties of the widget. The last value stays visible, and the line of a chart is interrupted. The cause does not matter, it can be the sensor, the device, the API or the network. Sending the same value again counts as a new one. Choose a longer time for a channel that is slow on purpose.
- **Events and alerts:** the API records what happened in the table `event`, with the level `info`, `warning` or `critical`. An alert is an event above `info`. It is active until its cause is gone, and then gets an `ended_at`. The bar at the bottom of the web client has a tab for each system, with the number of active alerts. It lists the newest 100 events. An event that repeats has one row, with its first and last start among those 100. `/ws/live` sends them as `"events"`, with the device of each and every system as `"systems"`, when a browser connects and after each change. They are kept in memory too, so alerts still arrive when the database does not answer.
- **Events are channels:** a device defines a `bool` channel with `"event": {"system": "Propulsion", "level": "critical", "text": "…"}` in `channels`. The event lasts for as long as the channel is `true`. Several devices can write to the same system. Archive the channel to remove the event. What happened while a device was offline is added later, with the time of the device.
- **What Praxis itself raises:** these are in the system `Praxis`, and are not channels. A device that is not connected and a database that is not storing are `critical`. A clock that is off by a second or more is a `warning`. Missing frames and refused values are a `warning` without a duration. Every device that sent data before is expected to be connected, also after a restart of the API. Archive a device that is out of service to end its alerts.
- **HTTP:** `PATCH /nodes` changes several nodes of a tree, all or none. `GET /channels` lists the channels with their last sample. `GET /channels/{key}/history?start=&end=&limit=` returns samples, newest first. Add `step=<seconds>` to get only the lowest and highest value in each step, which is what charts load. At most 8 requests for samples run at once, and every query of a request stops after 10 seconds. When a connection to the database breaks without a sign, the API gives up on it after 60 seconds and uses a new one. `GET /health` tells whether telemetry is being stored: `status` is `degraded` when the database refuses it or does not answer. A request has at most 10 MB. A `PATCH` with `expected_updated_at` is refused with 409 when someone else changed the node since.

Run the API as one process, because the live values are kept in memory. Devices are not authenticated yet, so only expose the API to a network you trust.

## Commands

By default, the API accepts commands for the original simulator (`1000000001`) and KEG (`1000000002`). An explicit `COMMAND_DEVICES` list in `api/.env` replaces these defaults.

A command is sent by its name. Users never choose a device: every device that registered the command gets it, all at the same time. Hardware can be replaced without changing schematics. Archive the old device, or its commands report that it is not connected.

- **Device to API:** `{"commands": {"lamp_on_cmd": {"type": "bool"}}}` on every connect. The API adds them to the Channels tree as `COMMAND` nodes.
- **Sending:** `POST /commands/{key}` with `{"value": true}`. A 4xx means that nothing was sent: unknown command, wrong type, or no device connected. Otherwise `outcome` is `succeeded` when every device confirmed, `failed` when a handler failed or a device is not connected, or `unknown` when there was no answer within 5 seconds or the connection was lost. `problems` lists what went wrong, as `{"device": "Pump A", "text": "not connected"}` for each device that did not confirm.
- **API to device:** `{"command": {"id": "…", "name": "lamp_on_cmd", "value": true, "priority": "normal", "start_within": 3, "after": {"messages": 57, "ms": 12}}}`, answered with `{"result": {"id": "…", "ok": true, "error": null}}`. Commands are never sent again.
- **`succeeded` only means that the handler returned.** What really happened is telemetry, such as `lamp_on_state`.
- **Late commands never run:** a device refuses a command that could not start within `start_within` seconds, because its handlers were busy or the network was slow. `after` tells how many messages the API had received over this connection, and how many milliseconds before the command the last one arrived. The device knows when it sent that message, so it can count the time without comparing clocks. A device refuses commands without `after`, so update the API before the devices.
- **Priority:** set it on the command in the Channels tree. `high` goes before waiting `normal` commands. `critical` does not wait: it runs beside the handler that is busy.
- **History:** every command is stored in the table `command_log`, with one record for each device that should have run it. Commands that no device could get are stored too. `GET /commands?key=&start=&end=&limit=` returns them, newest first. An answer that comes after the 5 seconds still replaces `unknown` there. `sender` stays empty until users can log in.
- **Without the database:** commands still work, because the API keeps them in memory. Their records are written once the database is back. Stopping the API before that loses those records, but its log has the commands. At most 100,000 records wait, and the API logs an error for each one after that.
- **On screen:** right-click an on/off command in the Channels tree and choose Send command. `x_cmd` is shown next to the channel `x_state` if there is one.

## Getting Started

### Backend (`api/`)

It needs [Rust](https://rustup.rs) 1.92 or newer.

1. Configure environment variables:
   ```bash
   cp api/.env.example api/.env
   # Set DATABASE_URL to a PostgreSQL database with the TimescaleDB extension
   ```
2. Run the API server:
   ```bash
   cd api
   cargo run
   ```
   The API listens on `http://127.0.0.1:8000` (routes under `/api/v1`). Set `PRAXIS_API_ADDRESS=0.0.0.0:8000` to accept devices from the network.

3. Optional — seed demo nodes while the API is running:
   ```bash
   cd api
   uv run --project tests scripts/seed_nodes.py
   ```

4. Run backend tests. The ones in Python use the API like a device and a browser do. They create temporary databases next to yours, and remove them:
   ```bash
   cd api
   cargo clippy --all-targets
   cargo test
   uv run --project tests --env-file .env python -m unittest discover -s tests
   ```

| File in `api/src` | What it does |
| --- | --- |
| `main.rs` | Starts and stops the API, and lists the routes. |
| `rules.rs`, `protocol.rs` | What is valid, and reading the messages of devices. |
| `ingest.rs`, `live.rs` | The WebSocket of a device, and the one of a browser. |
| `hub.rs`, `events.rs`, `catalog.rs` | What is in memory: current values, events, and the commands and devices of the trees. |
| `recorder.rs`, `tree.rs`, `journal.rs` | Write to the database in the background: samples, new channels, and records of commands and events. |
| `nodes.rs`, `commands.rs`, `history.rs` | The HTTP requests. |
| `clock.rs`, `watch.rs` | Measure the clocks of devices, and raise the alerts of Praxis itself. |

### Database changes

The API brings the database up to date when it starts, with the SQL files in `api/migrations`. To change a table, add a file with the next number and list it in `MIGRATIONS` in `api/src/db.rs`. Never change a migration that already ran somewhere.

The table `alembic_version` has the number of the last migration. The earlier Python API used the same table and the first five migrations. It cannot open a database that already has a later one.

### Rules that the web client and the device share

The API decides which data types, priorities, node types and names are valid. They are in `api/src/rules.rs`. After you change one of them, write the copies for the web client and the device. An API test fails when you forget it.

```bash
cd api
cargo test write_rules -- --ignored
```

### Device (`device/`)

```bash
cd device
uv run main.py    # simulated device, its channels are defined in main.py
uv run python -m unittest discover -s tests
```

### Event simulator

Run it at the repository root with the local API running, to see the event bar change. Two devices go through the same 40 seconds again and again, and both write to the system `Propulsion`. [Its settings](simulators/events/config.py) have every event and when it starts and stops.

```bash
uv run --project device -m simulators.events
```

After you stop it, Praxis reports `Device 1000000003` and `Device 1000000004` as not connected. Archive both in the Devices tree to end those alerts. Keep their folders in the Channels tree: Praxis ignores the events of archived channels, also when you run the simulator again.

### KEG simulator

Edit [the KEG settings](simulators/keg/config.py) to change the device number, connection address, sample interval, tank capacity, fill target, flow rates or pressures. Restart KEG after you save the file.

Run KEG at the repository root with the local API running. The default ingest address is `ws://127.0.0.1:8000/api/v1/ws/ingest`. Set `PRAXIS_INGEST_URL` to override it for one process.

```bash
uv run --project device -m simulators.keg
```

Praxis lists KEG as `Device 1000000002` on its first connection with the default settings.

To get a dashboard with all the toggles, values and charts, run the following command and copy the line that starts with `praxis0:`. Open an empty schematic in edit mode, paste the line and leave edit mode to use the controls.

```bash
uv run --project device -m simulators.keg.dashboard
```

**Enable test** runs a complete 30-second demonstration with one click. ON starts with fresh simulated tanks, takes over the valve controls and runs through fill, purge, pressure, simulated thrust, post-purge and vent. The display speeds up fill and vent. T+00 marks the start of the thrust display. OFF ends the demonstration early. On completion or OFF, all simulated valves close and manual control returns. A second ON during the run does not restart the clock.

The full test uses `keg_test_cmd` and `keg_test_state`. The two Value widgets use `keg_test_clock` and `keg_test_phase`. The [Python cycle](simulators/keg/cycle.py) changes the local simulation in memory. It sends no commands to other devices.

In manual mode, click either valve in a matching pair to operate both. The four pairs use `keg_supply_valves_cmd`, `keg_press_valves_cmd`, `keg_purge_valves_cmd` and `keg_main_valves_cmd`. Green indicates open and red indicates closed. Each tank still stops filling at its own target. The two main valves always switch together, even through the older commands below.

**Purge only** starts a separate simulated test. The clock counts down for five seconds. At T+00 the model opens its nitrogen outlet and both purge valves for five seconds. It then closes those three valves and returns the toggle to OFF. Change `COUNTDOWN_SECONDS` and `PURGE_SECONDS` in the settings to adjust the timing of both tests.

The test needs those three manual toggles OFF before it starts. While it runs, repeated ON commands leave the clock alone. OFF ends the test early. The test only controls these three valves, and any open Press branch still shares the outlet. A disconnect clears the countdown and closes all valves.

For a custom schematic, bind a Toggle to `keg_purge_test_cmd` and `keg_purge_test_state`. Bind two Value widgets to `keg_purge_clock` and `keg_purge_phase`.

The **KEG** event tab shows warnings for an unfed purge, simultaneous LOX press and vent, or a single open main. It shows a critical alert if both mains are open without both flows, or if a main and purge share an open path. The alerts clear when the condition ends. They never operate valves.

Each tank holds 30 liters and starts empty with its supply valve closed. In the Channels tree, right-click a valve command and choose "Send command". Send `true` to open the valve or `false` to close it. A schematic toggle uses the matching state channel to choose the next value.

| Control | Boolean command | Boolean state |
| --- | --- | --- |
| LOX Fill | `lox_supply_valve_cmd` | `lox_supply_valve_state` |
| Fuel Fill | `etoh_supply_valve_cmd` | `etoh_supply_valve_state` |
| N2 Outlet | `n2_outlet_valve_cmd` | `n2_outlet_valve_state` |
| LOX Press | `lox_press_valve_cmd` | `lox_press_valve_state` |
| Fuel Press | `etoh_press_valve_cmd` | `etoh_press_valve_state` |
| Both mains, LOX readback | `lox_main_valve_cmd` | `lox_main_valve_state` |
| Both mains, fuel readback | `etoh_main_valve_cmd` | `etoh_main_valve_state` |
| LOX Purge | `lox_purge_valve_cmd` | `lox_purge_valve_state` |
| Fuel Purge | `etoh_purge_valve_cmd` | `etoh_purge_valve_state` |
| LOX Vent | `lox_vent_valve_cmd` | `lox_vent_valve_state` |

Closing a fill valve pauses the fill. With the main valve closed and no added tank pressure, each tank reaches 10 liters after 60 seconds of filling at the default rates. KEG closes the fill valve at the target and refuses to reopen it until the level drops. Restart KEG to empty both tanks.

| Measurement | Liquid oxygen channel | Ethanol channel | Unit |
| --- | --- | --- | --- |
| Tank fill | `tank_lox_fill_pct` | `tank_etoh_fill_pct` | % |
| Absolute tank pressure | `tank_lox_pressure` | `tank_etoh_pressure` | bar(a) |
| Tank temperature | `tank_lox_temperature` | `tank_etoh_temperature` | °C |
| Supply rate | `lox_supply_rate` | `etoh_supply_rate` | g/s |
| Main flow | `lox_main_rate` | `etoh_main_rate` | g/s |
| Supply pressure | `lox_supply_pressure` | `etoh_supply_pressure` | bar |
| Manifold pressure | `lox_manifold_pressure` | `etoh_manifold_pressure` | bar |

The nitrogen outlet supplies both pressurization and purge branches. The `n2_outlet_pressure` and `purge_pressure` channels measure that shared line in bar. Each Press valve raises its tank pressure when the nitrogen outlet supplies pressure. LOX Vent lowers the oxygen tank pressure. Each Main valve drains its tank according to the simulated pressure. A purge can raise manifold pressure without any liquid flow.

Both main valves must be open and both tanks must supply liquid under pressure. Once a tank has no reserve, it can only pass along incoming liquid. The lower fraction of the two simulated flows limits the rise of `chamber_pressure`. The `thrust` display follows chamber pressure. Both readings drop to zero when either liquid flow stops. The configured values are display scales. KEG does not model combustion or predict engine performance.

The [sensors](simulators/keg/sensors.py) add independent fluctuations to the numeric readings. The default limits are 0.08 bar for pressure, 0.2 °C for temperature, 1% of the current flow rate and 0.08 percentage points for tank fill. Sensor noise does not change the amount of liquid in a tank.

Edit [the KEG settings](simulators/keg/config.py) to change the limits. Set a limit to zero to disable that noise. Increase `NOISE_TIME_SECONDS` for slower fluctuations.

Both tanks start at 1.013 bar absolute. The model uses -182.96 °C for liquid oxygen and 20 °C for ethanol, even when the tanks are empty.

KEG uses kilograms per second in the settings and publishes grams per second. Each supply pressure sensor measures gauge pressure downstream of the valve. An open valve gives a reading near 2 bar by default. A closed valve always reports 0 bar and 0 grams per second. Fill flow slows as tank pressure rises and stops when tank gauge pressure reaches supply pressure.

The [simulation](simulators/keg/simulation.py) holds temperature and density constant. It uses [liquid oxygen at its boiling point](https://encyclopedia.airliquide.com/oxygen) and [pure ethanol at 20 degrees Celsius](https://pubchem.ncbi.nlm.nih.gov/compound/Ethanol). The [device loop](simulators/keg/__main__.py) measures elapsed time between samples.

Run the simulator tests without the API.

```bash
uv run --project device -m unittest discover -s simulators/tests
```

### Web Client (`web-client/`)

1. Install dependencies and run the dev server:
   ```bash
   cd web-client
   npm ci
   npm run dev
   ```
   The web client reaches the API at `PRAXIS_API_URL` (`http://127.0.0.1:8000` if unset).

2. Run web tests and lint:
   ```bash
   cd web-client
   npm test
   npm run lint
   ```

## Deployment (Docker & Coolify)

The repository includes a production [docker-compose.yml](docker-compose.yml) and a Dockerfile for each deployed service (`db/Dockerfile`, `api/Dockerfile`, `web-client/Dockerfile`).

**Never deploy `device/` or `simulators/`.** They are for local testing only. `device/Dockerfile` is used only by [docker-compose.local.yml](docker-compose.local.yml), so do not add either one to `docker-compose.yml`.

### Coolify (Docker Compose)

1. In Coolify, create a **Docker Compose** resource pointing to this repository (`docker-compose.yml`). The stack includes PostgreSQL 17 with TimescaleDB (`db`), the Rust backend (`api`), and the Next.js frontend (`web`).
2. Assign domains to the exposed services in Coolify:
   - **`web`**: e.g. `https://praxis.example.com:3000`
   - **`api`**: e.g. `https://api.praxis.example.com:8000`. Only devices use this address. Leave it out when they are on the same network.
   - **`db`**: leave without a domain (internal network only).
3. Under **Environment Variables**, set:
   - `POSTGRES_PASSWORD=<strong-password>`
4. Deploy.
5. Keep `api` at **1 replica** because live telemetry state is held in memory.

Live values and commands pass through Next.js, so they stop when `web` restarts. To avoid that, let the proxy of Coolify send them to the API directly: give `api` the extra domain `https://praxis.example.com:8000/api/v1`, and make sure that the proxy keeps the path. Coolify removes it by default. The browser keeps the same address, so nothing else changes.

### Disk space

Every sample is kept until the disk is full, and a full disk stops the database. One device with 6 channels at 20 Hz writes about 1.25 GB per day, and less after a day, when it is compressed.

### Backups

The `backup` service dumps the database to the `backups` volume once a day, and keeps the newest 7 dumps. Set `BACKUP_KEEP` to keep another number. It skips a backup when the disk has less free space than the size of the database, and logs an error. **The volume is on the same server, so copy the dumps to another place too.**

To restore a dump, stop `api` and restore into a new, empty database:

```bash
docker compose stop api
docker compose exec backup psql -c "CREATE DATABASE restored"
docker compose exec backup psql -d restored -c "CREATE EXTENSION IF NOT EXISTS timescaledb"
docker compose exec backup psql -d restored -c "SELECT timescaledb_pre_restore()"
docker compose exec backup pg_restore --no-owner -d restored /backups/praxis-<time>.dump
docker compose exec backup psql -d restored -c "SELECT timescaledb_post_restore()"
```

Check the data, then set `POSTGRES_DB=restored` and deploy again.

### Local Docker Compose

Use `docker-compose.local.yml` to bind localhost ports (`3000`, `8000`, `5432`):

```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml up --build
```

To also run the simulated telemetry device:

```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml --profile simulator up --build
```
