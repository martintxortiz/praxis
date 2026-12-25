# Praxis

Monorepo containing the Praxis web client and backend API.

## Structure

- `/web-client` — Next.js (TypeScript / React) dashboard, workspace explorer, and schematic editor.
- `/api` — FastAPI + SQLModel (`uv`) backend API (`praxis-api`).

## Getting Started

### Backend (`api/`)

1. Configure environment variables:
   ```bash
   cp api/.env.example api/.env
   # Set DATABASE_URL to your PostgreSQL connection string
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

4. Run backend tests:
   ```bash
   cd api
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

2. Run web tests and lint:
   ```bash
   cd web-client
   npm test
   npm run lint
   ```
