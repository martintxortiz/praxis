import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy.exc import DataError
from sqlmodel import Session
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from praxis_api.db.engine import engine, migrate_database
from praxis_api.nodes.models import create_roots
from praxis_api.nodes.router import devices_router, nodes_router
from praxis_api.telemetry.catalog import catalog
from praxis_api.telemetry.commands import commands_router
from praxis_api.telemetry.events import events
from praxis_api.telemetry.journal import journal
from praxis_api.telemetry.recorder import recorder
from praxis_api.telemetry.router import telemetry_router
from praxis_api.telemetry.watch import load_known_devices, watch

MAX_BODY_BYTES = 10_000_000  # the web client accepts schematics of up to 8 MB


@asynccontextmanager
async def lifespan(app: FastAPI):
    migrate_database()
    with Session(engine) as session:
        create_roots(session)
        catalog.refresh(session)
        load_known_devices(session)
        events.load(session)
    recording = asyncio.create_task(recorder.run())
    journaling = asyncio.create_task(journal.run())
    watching = asyncio.create_task(watch())
    yield
    watching.cancel()
    # Frames that are still queued were not confirmed, so their devices send them again.
    recording.cancel()
    await journal.finish()
    journaling.cancel()


class Health(BaseModel):
    # The API still answers with 200 when degraded, because live values and commands go on without the database.
    status: Literal["ok", "degraded"]
    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    is_storing: bool  # false while the database refuses telemetry, or does not answer
    queued_samples: int


api = APIRouter(prefix="/api/v1")


@api.get("/health", tags=["Health"], response_model=Health)
async def health_check() -> Health:
    is_storing = recorder.is_storing
    return Health(status="ok" if is_storing else "degraded", is_storing=is_storing, queued_samples=recorder.queued_samples)


api.include_router(nodes_router)
api.include_router(devices_router)
api.include_router(telemetry_router)
api.include_router(commands_router)


class BodyLimit:
    """Refuses requests that are too big while they arrive, so that they never fill the memory or the database."""

    def __init__(self, app: ASGIApp) -> None:
        self._app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        received = 0

        async def limited_receive() -> Message:
            nonlocal received
            message = await receive()
            received += len(message.get("body", b""))
            if received > MAX_BODY_BYTES:
                raise HTTPException(status_code=413, detail=f"A request can have at most {MAX_BODY_BYTES} bytes")
            return message

        await self._app(scope, limited_receive if scope["type"] == "http" else receive, send)


async def refuse_invalid_data(_request: Request, _error: Exception) -> JSONResponse:
    """For input that only the database refuses, such as a text with a NUL character."""
    return JSONResponse({"detail": "The database cannot store this value"}, status_code=422)


# Include last: include_router copies the routes registered at call time.
app = FastAPI(title="Praxis API", lifespan=lifespan)
app.include_router(api)
app.add_middleware(BodyLimit)
app.add_exception_handler(DataError, refuse_invalid_data)
