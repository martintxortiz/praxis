# Praxis

Monorepo containing the Praxis web client, the backend API and the device client.

## Structure

- `/web-client` — Next.js (TypeScript / React) dashboard, workspace explorer, and schematic editor.
- `/api` — FastAPI + SQLModel (`uv`) backend API (`praxis-api`).
- `/device` — Python client that sends telemetry to the API, with a simulator.

## Telemetry

```
device --/ws/ingest/{device_id}--> API --/ws/live--> Next.js --> browser
                                    |
                                    +--> TimescaleDB (table `sample`)
```

- **Device to API:** one JSON frame for each moment, `{"seq": 1, "time": <Unix ns>, "values": {"tank_p": 3.2}, "channels": {"tank_p": {"unit": "bar", "type": "float"}}}`. `channels` is only there for channels the device just defined. The API answers `{"ack": 1}` once everything up to that frame is stored. Devices keep and resend what was not confirmed. Storing a frame twice has no effect. Times are stored in whole microseconds, with one value of a channel for each. A frame has at most 1,000,000 characters. The API answers an invalid frame with `{"error": "…"}` and skips it, so that the frames after it still arrive. It also answers `{"error": "…"}` when single values are not stored: a value that does not have the type that the device defined, an integer of 2^53 or more, or a live channel that another connected device is already sending. The other values of that frame are stored, and each channel is reported once per connection.
- **API to web client:** the browser sends the channels it shows, and gets only the values that changed with the time they were measured, up to 50 times per second. For a channel that changed more often it also gets the lowest and highest value in between, as `"peaks": {"tank_p": [[<Unix ms>, 9.1]]}`. Charts draw those, so a short peak is visible live.
- **One address:** the browser only knows the address of the web client. Next.js passes `/api/v1/ws/live`, `/api/v1/commands/{key}` and `/api/v1/channels/{key}/history` on to the API. The API accepts live connections only from pages with the address that the browser connected to.
- **Missing frames:** a device numbers its frames with `seq`, and connects with `?session=<text>`, which is different every time its program starts. When numbers are missing, the API logs a warning and adds a record to the table `telemetry_gap`: the device, how many frames, and the time before and after them. Devices that send no `session` are not checked.
- **Devices:** create one in the Devices tree. It gets an ID of 10 digits that never changes, which it connects with. Its name can be changed at any time. A device that connects with an ID that does not exist yet is added to the tree. `GET /devices` and `GET /devices/{device_id}` return the ID and name.
- **Channels:** devices define them, with their name and unit. New ones are added to the Channels tree in a folder named after the device. Users can move, describe and archive them, but not rename them.
- **Data types:** every channel is `float`, `int`, `bool` or `str`. Users choose it when they create a channel and cannot change it after. The type that a device defines wins. For devices that do not send one it is guessed from the first value.
- **Clocks:** samples have the time of the device, and commands have the time of the API. The API measures how far the clock of each device is ahead, and stores it in the table `clock_offset` on every connection and when it changes by 100 ms or more. Subtract `offset_ms` from the time of a sample to compare it with a command. The API logs a warning when a clock is off by a second or more. The offset includes the delay of the network.
- **`--` on screen** means there is no live value. Values are cleared when the device or the API is gone for more than 5 seconds.
- **HTTP:** `PATCH /nodes` changes several nodes of a tree, all or none. `GET /channels` lists the channels with their last sample. `GET /channels/{key}/history?start=&end=&limit=` returns samples, newest first. Add `step=<seconds>` to get only the lowest and highest value in each step, which is what charts load. At most 8 history requests run at once, and every request to the database stops after 10 seconds. `GET /health` tells whether telemetry is being stored: `status` is `degraded` when the database refuses it or does not answer. A request has at most 10 MB. A `PATCH` with `expected_updated_at` is refused with 409 when someone else changed the node since.

Run the API as one process, because the live values are kept in memory. Devices are not authenticated yet, so only expose the API to a network you trust.

## Commands

Only the simulator, which has the reserved device ID `1000000001`, can take commands for now. Set `COMMAND_DEVICES` in `api/.env` to a list of IDs to try more devices.

A command is sent by its name. Users never choose a device: every device that registered the command gets it, all at the same time. Hardware can be replaced without changing schematics. Archive the old device, or its commands report that it is not connected.

- **Device to API:** `{"commands": {"lamp_on_cmd": {"type": "bool"}}}` on every connect. The API adds them to the Channels tree as `COMMAND` nodes.
- **Sending:** `POST /commands/{key}` with `{"value": true}`. A 4xx means that nothing was sent: unknown command, wrong type, or no device connected. Otherwise `outcome` is `succeeded` when every device confirmed, `failed` when a handler failed or a device is not connected, or `unknown` when there was no answer within 5 seconds or the connection was lost. `problems` lists what went wrong, as `{"device": "Pump A", "text": "not connected"}` for each device that did not confirm.
- **API to device:** `{"command": {"id": "…", "name": "lamp_on_cmd", "value": true, "priority": "normal", "start_within": 3}}`, answered with `{"result": {"id": "…", "ok": true, "error": null}}`. Commands are never sent again.
- **`succeeded` only means that the handler returned.** What really happened is telemetry, such as `lamp_on_state`.
- **Late commands never run:** a device refuses a command that could not start within `start_within` seconds, because its handlers were busy.
- **Priority:** set it on the command in the Channels tree. `high` goes before waiting `normal` commands. `critical` does not wait: it runs beside the handler that is busy.
- **History:** every command is stored in the table `command_log`, with one record for each device that should have run it. Commands that no device could get are stored too. `GET /commands?key=&start=&end=&limit=` returns them, newest first. An answer that comes after the 5 seconds still replaces `unknown` there. `sender` stays empty until users can log in.
- **Without the database:** commands still work, because the API keeps them in memory. Their records are written once the database is back. Stopping the API before that loses those records, but its log has them.
- **On screen:** right-click an on/off command in the Channels tree and choose Send command. `x_cmd` is shown next to the channel `x_state` if there is one.

## Getting Started

### Backend (`api/`)

1. Configure environment variables:
   ```bash
   cp api/.env.example api/.env
   # Set DATABASE_URL to a PostgreSQL database with the TimescaleDB extension
   ```
2. Install dependencies and run the API server:
   ```bash
   cd api
   uv sync
   uv run praxis-api
   ```
   The API listens on `http://127.0.0.1:8000` (routes under `/api/v1`).

3. Optional — seed demo nodes while the API is running:
   ```bash
   cd api
   uv run python scripts/seed_nodes.py
   ```

4. Run backend tests (they create a temporary database next to yours, and remove it):
   ```bash
   cd api
   uv run python -m unittest discover -s tests
   ```

### Database changes

The API brings the database up to date when it starts, with the migrations in `api/src/praxis_api/db/migrations/versions`. To change a table, change its model and generate a migration. Generating needs a database that has all earlier migrations.

```bash
cd api
uv run alembic revision --autogenerate --rev-id 0004 -m "add something"
```

Read the generated file before you start the API. The table `sample` has no model, so write its migrations by hand. Never change a migration that already ran somewhere.

### Rules that the web client and the device share

The API decides which data types, priorities, node types and names are valid. After you change one of them, write the copies for the web client and the device. An API test fails when you forget it.

```bash
cd api
uv run python scripts/write_rules.py
```

### Device (`device/`)

```bash
cd device
uv run main.py    # simulated device, its channels are defined in main.py
uv run python -m unittest discover -s tests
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

The repository includes a production [docker-compose.yml](docker-compose.yml) and per-service Dockerfiles (`api/Dockerfile`, `web-client/Dockerfile`, `device/Dockerfile`).

### Coolify (Docker Compose)

1. In Coolify, create a **Docker Compose** resource pointing to this repository (`docker-compose.yml`). The stack includes PostgreSQL 17 with TimescaleDB (`db`), the FastAPI backend (`api`), and the Next.js frontend (`web`).
2. Assign domains to the exposed services in Coolify:
   - **`web`**: e.g. `https://praxis.example.com:3000`
   - **`api`**: e.g. `https://api.praxis.example.com:8000`. Only devices use this address. Leave it out when they are on the same network.
   - **`db`**: leave without a domain (internal network only).
3. Under **Environment Variables**, set:
   - `POSTGRES_PASSWORD=<strong-password>`
4. Deploy.
5. Keep `api` at **1 replica / 1 worker** because live telemetry state is held in memory.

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
