import asyncio
import logging
from datetime import datetime
from enum import StrEnum
from typing import Any
from uuid import UUID

from sqlalchemy import JSON, DateTime, Enum, Executable, update
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.exc import DataError, IntegrityError
from sqlmodel import Field, SQLModel, col

from praxis_api.db.engine import engine
from praxis_api.nodes.models import Priority

logger = logging.getLogger("uvicorn.error")

RETRY_SECONDS = 1
FINISH_SECONDS = 5


class Outcome(StrEnum):
    SUCCEEDED = "succeeded"  # the handler returned. What the hardware did is only visible in telemetry.
    FAILED = "failed"  # a handler failed, or a device did not get the command
    UNKNOWN = "unknown"  # sent, but there was no answer. It may or may not have been executed, or still be running.


def _stored_as_text(type: type[StrEnum]) -> Enum:
    """Stores the values as text, not as a PostgreSQL enum, so that adding one later needs no migration."""
    return Enum(type, native_enum=False, length=32, values_callable=list)


class CommandRecord(SQLModel, table=True):
    """What one device was told to do, and how that ended. A command for several devices has one record for each."""

    __tablename__ = "command_log"

    id: UUID = Field(primary_key=True)  # the same for every device that should get the command
    device: str = Field(primary_key=True)
    key: str
    value: Any = Field(sa_type=JSON().with_variant(JSONB, "postgresql"), nullable=False)
    priority: Priority = Field(sa_type=_stored_as_text(Priority))
    sender: str | None = None  # empty until users can log in
    sent_at: datetime = Field(sa_type=DateTime(timezone=True), index=True)  # by the clock of the API, like `answered_at`
    answered_at: datetime | None = Field(default=None, sa_type=DateTime(timezone=True))
    outcome: Outcome = Field(sa_type=_stored_as_text(Outcome))
    error: str | None = None


class ClockOffset(SQLModel, table=True):
    """How far the clock of a device is ahead of the clock of the API. Subtract it from the time of a sample to compare the two."""

    __tablename__ = "clock_offset"

    device: str = Field(primary_key=True)
    measured_at: datetime = Field(primary_key=True, sa_type=DateTime(timezone=True))  # by the clock of the API
    offset_ms: float


class Journal:
    """Writes records in the background and in order, so that a slow or broken database never delays a command.

    Separate from the recorder, so that neither can hold up the other.
    """

    # ponytail: kept in memory, so stopping the API while the database is down loses what is waiting. The log of the API still has it.
    def __init__(self) -> None:
        self._queue: asyncio.Queue[Executable] = asyncio.Queue()

    def write(self, statement: Executable) -> None:
        self._queue.put_nowait(statement)

    async def run(self) -> None:
        while True:
            statement = await self._queue.get()
            while True:
                try:
                    await asyncio.to_thread(_execute, statement)
                    break
                except (DataError, IntegrityError):  # trying again would fail again, and hold up everything after it
                    logger.exception("Lost a record that the database does not accept")
                    break
                except Exception as error:
                    logger.error("Could not write to the journal, trying again: %s", error)
                    await asyncio.sleep(RETRY_SECONDS)
            self._queue.task_done()

    async def finish(self) -> None:
        """Waits for what is still in the queue, but not forever."""
        try:
            async with asyncio.timeout(FINISH_SECONDS):
                await self._queue.join()
        except TimeoutError:
            logger.error("Lost %d records that could not be written", self._queue.qsize() + 1)


def _execute(statement: Executable) -> None:
    with engine.begin() as connection:
        connection.execute(statement)


journal = Journal()


def record_end(id: UUID, device: str, outcome: Outcome, error: str | None, answered_at: datetime | None) -> None:
    """Completes the record of a command. An answer that comes late still replaces `unknown`, but nothing replaces an answer."""
    journal.write(
        update(CommandRecord)
        .where(col(CommandRecord.id) == id, col(CommandRecord.device) == device, col(CommandRecord.outcome) == Outcome.UNKNOWN)
        .values(outcome=outcome, error=error and error.replace("\x00", ""), answered_at=answered_at)
    )
