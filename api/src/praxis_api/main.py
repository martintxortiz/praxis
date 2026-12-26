import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import APIRouter, FastAPI
from pydantic import BaseModel, Field
from sqlmodel import Session

from praxis_api.db.engine import create_db_and_tables, engine
from praxis_api.nodes.models import create_roots
from praxis_api.nodes.router import devices_router, nodes_router
from praxis_api.telemetry.commands import commands_router
from praxis_api.telemetry.recorder import recorder
from praxis_api.telemetry.router import telemetry_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    create_db_and_tables()
    with Session(engine) as session:
        create_roots(session)
    recording = asyncio.create_task(recorder.run())
    yield
    # Frames that are still queued were not confirmed, so their devices send them again.
    recording.cancel()


class Health(BaseModel):
    status: str = "ok"
    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    is_storing: bool  # false while the database refuses telemetry
    queued_samples: int


api = APIRouter(prefix="/api/v1")


@api.get("/health", tags=["Health"], response_model=Health)
async def health_check() -> Health:
    return Health(is_storing=recorder.is_storing, queued_samples=recorder.queued_samples)


api.include_router(nodes_router)
api.include_router(devices_router)
api.include_router(telemetry_router)
api.include_router(commands_router)

# Include last: include_router copies the routes registered at call time.
app = FastAPI(title="Praxis API", lifespan=lifespan)
app.include_router(api)
