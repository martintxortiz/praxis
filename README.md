# Praxis

Monorepo containing the Praxis web client, the backend API and the device client.

## Structure

- `/web-client` — Next.js (TypeScript / React) dashboard, workspace explorer, and schematic editor.
- `/api` — FastAPI + SQLModel (`uv`) backend API (`praxis-api`).
- `/device` — Python client that sends telemetry to the API, with a simulator.

## Telemetry

```
device --/ws/ingest/{device_id}--> API --/ws/live--> web client
                                    |
                                    +--> TimescaleDB (table `sample`)
```

- **Device to API:** one JSON frame for each moment, `{"seq": 1, "time": <Unix ns>, "values": {"tank_p": 3.2}, "channels": {"tank_p": {"unit": "bar"}}}`. `channels` is only there for channels the device just defined. The API answers `{"ack": 1}` once everything up to that frame is stored. Devices keep and resend what was not confirmed. Storing a frame twice has no effect.
- **API to web client:** the browser sends the channels it shows, and gets only the values that changed with the time they were measured, up to 50 times per second.
- **Channels:** devices define them, with their name and unit. New ones are added to the Channels tree in a folder named after the device. Users can move, describe and archive them, but not rename them.
- **`--` on screen** means there is no live value. Values are cleared when the device or the API is gone for more than 5 seconds.
- **HTTP:** `GET /channels` lists the channels with their last sample. `GET /channels/{key}/history?start=&end=&limit=` returns samples, newest first. Add `step=<seconds>` to get only the lowest and highest value in each step, which is what charts load. `GET /health` tells whether telemetry is being stored.

Run the API as one process, because the live values are kept in memory. Devices are not authenticated yet, so only expose the API to a network you trust.

## Getting Started

### Backend (`api/`)

1. Configure environment variables:
   ```bash
   cp api/.env.example api/.env
   # Set DATABASE_URL to a PostgreSQL database with the TimescaleDB extension
   # Set ALLOWED_ORIGINS when the web client is not on localhost:3000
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
   By default `web-client` connects to `PRAXIS_API_URL` (`http://127.0.0.1:8000` if unset).
   The browser reads live values from `PRAXIS_WS_URL` or `NEXT_PUBLIC_PRAXIS_WS_URL` at runtime (defaulting to `ws://127.0.0.1:8000/api/v1/ws/live` on localhost, or `wss://api.<domain>/api/v1/ws/live` on deployed domains).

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
   - **`api`**: e.g. `https://api.praxis.example.com:8000`
   - **`db`**: leave without a domain (internal network only).
3. Under **Environment Variables**, set:
   - `POSTGRES_PASSWORD=<strong-password>`
   - `ALLOWED_ORIGINS=https://praxis.example.com` (comma-separated, no spaces)
   - Optional: `PRAXIS_WS_URL=wss://api.praxis.example.com/api/v1/ws/live` (or `NEXT_PUBLIC_PRAXIS_WS_URL`) — read at runtime, so no build-time flag or build cache clear is required. When unset, `web` automatically derives `wss://api.<domain>/api/v1/ws/live` (or uses Coolify's `api` service URL if injected).
4. Deploy.
5. Keep `api` at **1 replica / 1 worker** because live telemetry state is held in memory.

### Local Docker Compose

Use `docker-compose.local.yml` to bind localhost ports (`3000`, `8000`, `5432`):

```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml up --build
```

To also run the simulated telemetry device:

```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml --profile simulator up --build
```
