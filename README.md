# Praxis

Praxis records telemetry from test hardware, shows it live in the browser, and sends commands back to the hardware.

```
device --/ws/ingest/{device_id}--> API --/ws/live--> Next.js --> browser
                                    |
                                    +--> TimescaleDB
```

| Folder | What it is |
| --- | --- |
| [`api`](api/README.md) | The Rust API. It stores telemetry, relays it to browsers, and passes commands to devices. |
| [`web-client`](web-client/README.md) | The Next.js dashboard, with editors for schematics and grids. |
| [`device`](device/README.md) | The Python library that connects a device to the API. |
| [`simulator`](simulator/README.md) | Simulated test stands, and the fluid library that they use. |
| `db` | The PostgreSQL 17 image with TimescaleDB, and the backup script. |

**Praxis has no login.** Anyone who can open the web client or reach the API can read all data and send commands. Read [Restrict access](#restrict-access) before you put it on the internet.

Praxis must not be the only safety system. Use a hardware stop that works when every computer is off.

## Run it with Docker

1. Copy `.env.example` to `.env`, and set `POSTGRES_PASSWORD`.
2. Start the stack with a simulated device:
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.local.yml --profile simulator up --build
   ```
3. Open `http://localhost:3000`. The Channels tree lists the channels of `Device 1000000001`.

Leave out `--profile simulator` to start without the device. The ports only accept connections from your computer. Set `LOCAL_WEB_PORT`, `LOCAL_API_PORT` or `LOCAL_DB_PORT` in `.env` when a port is taken.

## Develop

You need [Rust](https://rustup.rs) 1.92, [Node.js](https://nodejs.org) 22, [uv](https://docs.astral.sh/uv/) and Docker. Run each part in its own terminal.

1. Start the database, with the `.env` from above:
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.local.yml up --build db
   ```
2. Copy `api/.env.example` to `api/.env`, add the database password to `DATABASE_URL`, and start the API:
   ```bash
   cd api
   cargo run
   ```
3. Start the web client on `http://localhost:3000`:
   ```bash
   cd web-client
   npm ci
   npm run dev
   ```
4. Start a simulated device:
   ```bash
   cd device
   uv run main.py
   ```

The README of each folder has the commands for its tests.

## Deploy with Coolify

Coolify deploys [docker-compose.yml](docker-compose.yml), which has four services: `db`, `backup`, `api` and `web`. It leaves out `device` and `simulator`, which are for local tests.

1. Create a Docker Compose resource from this repository.
2. Set the environment variable `POSTGRES_PASSWORD`. The deployment stops when it is empty. Create a password with `openssl rand -hex 32`.
3. Give `web` a domain with the port `3000`.
4. Give `api` a domain with the port `8000` if devices connect from another network. Browsers do not need it.
5. Leave `db` and `backup` without a domain.
6. Restrict access to every domain, and then deploy.

Run one replica of `api`, because it keeps the live values in memory.

### Restrict access

Add a password in the proxy for `web` and for `api`. Coolify describes the two labels that each service needs in its [guide to basic auth](https://coolify.io/docs/knowledge-base/proxy/traefik/basic-auth). Keep the password hash out of a public repository.

A device sends the password as part of its address, in the form `wss://user:password@host/api/v1/ws/ingest`. The simulators read that address from `PRAXIS_INGEST_URL`.

Open both domains in a private browser window after the deployment. Each one must ask for the password.

### Keep live values during a restart of the web client

Live values and commands pass through Next.js, so they stop while `web` restarts. The proxy can send them to the API directly. Give `api` a second domain: the host name of `web`, port `8000` and the path `/api/v1`. The proxy must keep that path, because the API expects it.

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
