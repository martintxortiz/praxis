from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import APIRouter, FastAPI
from pydantic import BaseModel, Field
from sqlmodel import Session

from praxis_api.db.engine import create_db_and_tables, engine
from praxis_api.nodes.models import create_roots
from praxis_api.nodes.router import nodes_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    create_db_and_tables()
    with Session(engine) as session:
        create_roots(session)
    yield


class Health(BaseModel):
    status: str = "ok"
    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


api = APIRouter(prefix="/api/v1")


@api.get("/health", tags=["Health"], response_model=Health)
async def health_check() -> Health:
    return Health()


api.include_router(nodes_router)

# Include last: include_router copies the routes registered at call time.
app = FastAPI(title="Praxis API", lifespan=lifespan)
app.include_router(api)
