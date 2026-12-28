# Praxis

Praxis records telemetry from test hardware, shows it live in the browser, and sends commands back to the hardware.

```
device --/ws/ingest/{device_id}--> API --/ws/live--> web server --> browser
                                    |
                                    +--> TimescaleDB
```

| Folder | What it is |
| --- | --- |
| [`api`](api/README.md) | The Rust API. It stores telemetry, relays it to browsers, and passes commands to devices. |
| [`web-client`](web-client/README.md) | The dashboard in the browser, with editors for schematics and grids. |
| [`device`](device/README.md) | The Python library that connects a device to the API. |
| [`simulator`](simulator/README.md) | Simulated test stands, and the fluid library that they use. |
| `db` | The PostgreSQL 17 image with TimescaleDB, and the backup script. |

**Every user can send commands.** People log in with a password and devices send a key, but there are no roles yet. The [API README](api/README.md#access) explains both.

Praxis must not be the only safety system. Use a hardware stop that works when every computer is off.

## Run it with Docker

1. Copy `.env.example` to `.env`, and set `POSTGRES_PASSWORD`.
2. Start the stack:
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.local.yml up --build -d
   ```
3. Create a key for the simulated device:
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.local.yml exec api /praxis-api add-key 1000000001
   ```
4. Set `PRAXIS_DEVICE_KEY` in `.env` to that key, and start the simulated device:
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.local.yml --profile simulator up --build -d
   ```
5. Open `http://localhost:3000` and log in as `admin` with the password `praxis-local-only`, or `PRAXIS_ADMIN_PASSWORD` if you set it. The Channels tree lists the channels of `Device 1000000001`.

The ports only accept connections from your computer. Set `LOCAL_WEB_PORT`, `LOCAL_API_PORT` or `LOCAL_DB_PORT` in `.env` when a port is taken.

## Develop

You need [Rust](https://rustup.rs) 1.92, [Node.js](https://nodejs.org) 22, [uv](https://docs.astral.sh/uv/) and Docker. Run each part in its own terminal.

1. Start the database, with the `.env` from above:
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.local.yml up --build db
   ```
2. Copy `api/.env.example` to `api/.env`, add the database password to `DATABASE_URL`, set `PRAXIS_ADMIN_PASSWORD` for the user `admin`, and start the API:
   ```bash
   cd api
   cargo run
   ```
   Create a key for the simulated device in another terminal:
   ```bash
   cd api
   cargo run -- add-key 1000000001
   ```
3. Start the web client on `http://localhost:3000`:
   ```bash
   cd web-client
   npm ci
   npm run dev
   ```
4. Start a simulated device. Set `PRAXIS_DEVICE_KEY` to its key first:
   ```bash
   cd device
   uv run main.py
   ```

The README of each folder has the commands for its tests.

## Deploy with Coolify

Coolify deploys [docker-compose.yml](docker-compose.yml), which has four services: `db`, `backup`, `api` and `web`. It leaves out `device` and `simulator`, which are for local tests.

1. Create a Docker Compose resource from this repository.
2. Set the environment variable `POSTGRES_PASSWORD`. The deployment stops when it is empty. Create a password with `openssl rand -hex 32`.
   Set `PRAXIS_ADMIN_PASSWORD` too. It is the password of the first user, `admin`.
3. Give `web` a domain with the port `3000`.
4. Give `api` a domain with the port `8000` if devices connect from another network. Browsers do not need it.
5. Leave `db` and `backup` without a domain.
6. Use `https` for every domain, and then deploy.
7. Create the other users and the device keys, see below.

Run one replica of `api`, because it keeps the live values in memory.

### Create users and device keys

Open a terminal on the server, find the container of `api` with `docker ps`, and run:

```bash
docker exec -it <container> /praxis-api add-user alice
docker exec <container> /praxis-api add-key 2000000001
```

A device connects to `wss://host/api/v1/ws/ingest`. The device library and the simulators read the key from `PRAXIS_DEVICE_KEY`.

**Remove the proxy password of `api`** if you added one earlier. It uses the same header as the device key, so a device cannot send both.

### Keep live values during a restart of the web client

Live values and commands pass through the web server, so they stop while `web` restarts. The proxy can send them to the API directly. Give `api` a second domain: the host name of `web`, port `8000` and the path `/api/v1`. The proxy must keep that path, because the API expects it.

### Disk space

Praxis keeps every sample. A full disk stops the database. One device with 6 channels at 20 Hz writes about 1.25 GB per day. TimescaleDB compresses the samples after one day.

### Backups

The `backup` service dumps the database to the `backups` volume once a day and keeps the newest 7 dumps. `BACKUP_KEEP` changes that number. The service logs an error and skips the dump when the free disk space is smaller than the database.

**Copy the dumps to another server.** The volume is on the same disk as the database.

To restore the newest dump, stop `api` and open a shell in the `backup` container. Run these commands:

```bash
psql -c "CREATE DATABASE restored"
psql -d restored -c "CREATE EXTENSION IF NOT EXISTS timescaledb"
psql -d restored -c "SELECT timescaledb_pre_restore()"
pg_restore --no-owner -d restored "$(ls -1 /backups/praxis-*.dump | tail -n 1)"
psql -d restored -c "SELECT timescaledb_post_restore()"
```

Check the data, set `POSTGRES_DB=restored`, and deploy again.

## Plans

[ROADMAP.md](ROADMAP.md) lists the work up to version 1.0.0.
