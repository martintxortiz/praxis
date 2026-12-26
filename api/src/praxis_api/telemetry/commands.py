import asyncio
import json
import logging
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, WebSocketDisconnect
from pydantic import AwareDatetime, BaseModel
from sqlalchemy import insert
from sqlmodel import col, select

from praxis_api.db.base import utcnow
from praxis_api.nodes.router import SessionDep
from praxis_api.telemetry.catalog import RegisteredCommand, catalog
from praxis_api.telemetry.hub import DeviceLink, hub
from praxis_api.telemetry.journal import CommandRecord, Outcome, journal, record_end
from praxis_api.telemetry.models import ChannelKey, CommandResult, CommandValue

logger = logging.getLogger("uvicorn.error")

# A command that cannot start this soon is refused, because nobody expects it to still happen after that.
START_WITHIN_SECONDS = 3
# Longer, so that a device can still answer that a command came too late.
COMMAND_TIMEOUT_SECONDS = 5

commands_router = APIRouter(prefix="/commands", tags=["Commands"])


class CommandRequest(BaseModel):
    value: CommandValue


class DeviceProblem(BaseModel):
    device: str  # the name of the device
    text: str


class CommandResponse(BaseModel):
    id: UUID
    outcome: Outcome
    devices: int  # how many should have run it
    confirmed: int  # how many of those answered that they did
    problems: list[DeviceProblem]  # what went wrong, for every device that did not confirm


async def find_command(key: ChannelKey) -> RegisteredCommand:
    """Only looks in memory: a slow or broken database must not stop a command."""
    command = catalog.commands.get(key)
    if command is None:
        raise HTTPException(status_code=404, detail=f"There is no command {key}")
    # An archived device was taken out of service, so nobody misses it. While it is connected it still gets commands.
    devices = tuple(device for device in command.devices if device.id in hub.commandable or not device.is_archived)
    if not devices:
        raise HTTPException(status_code=409, detail=f"No device has registered {key}. Nothing was sent.")
    return command._replace(devices=devices)


@commands_router.post("/{key}", response_model=CommandResponse)
async def send_command(request: CommandRequest, command: Annotated[RegisteredCommand, Depends(find_command)]):
    """Sends a value to every device that registered the command, all at the same time, and waits for their answers.

    An error status (4xx) means that nothing was sent. Otherwise `outcome` tells how it went, and only is `succeeded` when
    every device confirmed. A device that is not connected does not stop the others. Commands are never sent twice.
    """
    if command.type is None or not command.type.accepts(request.value):
        raise HTTPException(status_code=422, detail=f"{command.key} takes a {command.type} value. Nothing was sent.")
    names = {device.id: device.name for device in command.devices}
    links: list[DeviceLink] = []
    problems: dict[str, str] = {}  # by the id of the device
    for device in command.devices:
        link = hub.commandable.get(device.id)
        if link is None:
            problems[device.id] = "not connected"
        elif link.commands.get(command.key) != command.type:
            problems[device.id] = f"does not have this command as {command.type}"
        else:
            links.append(link)

    id = uuid4()
    _record_start(id, command, request.value, problems)
    if not links:
        refusals = " ".join(f"{names[device]}: {problem}." for device, problem in problems.items())
        raise HTTPException(status_code=409, detail=f"{refusals} Nothing was sent.")
    results = await asyncio.gather(*(_execute(id, link, command, request.value) for link in links))
    outcomes = {outcome for outcome, _ in results}
    if problems or Outcome.FAILED in outcomes:
        outcome = Outcome.FAILED
    else:
        outcome = Outcome.UNKNOWN if Outcome.UNKNOWN in outcomes else Outcome.SUCCEEDED
    for link, (result, error) in zip(links, results, strict=True):
        if result != Outcome.SUCCEEDED:
            problems[link.device_id] = (error or "failed").rstrip(".")
    logger.info("Command %s (%s): %s = %r %s %s", id, command.priority, command.key, request.value, outcome, problems or "")
    return CommandResponse(
        id=id,
        outcome=outcome,
        devices=len(command.devices),
        confirmed=len(command.devices) - len(problems),
        problems=[DeviceProblem(device=names[device], text=problem) for device, problem in problems.items()],
    )


@commands_router.get("", response_model=list[CommandRecord])
def list_sent_commands(
    session: SessionDep,
    key: ChannelKey | None = None,
    start: AwareDatetime | None = None,
    end: AwareDatetime | None = None,
    limit: Annotated[int, Query(ge=1, le=10_000)] = 1000,
):
    """Every command that was sent or could not be sent, newest first. There is one record for each device that should have run it."""
    query = select(CommandRecord).order_by(col(CommandRecord.sent_at).desc(), col(CommandRecord.device)).limit(limit)
    if key:
        query = query.where(CommandRecord.key == key)
    if start:
        query = query.where(col(CommandRecord.sent_at) >= start)
    if end:
        query = query.where(col(CommandRecord.sent_at) <= end)
    return session.exec(query).all()


def _record_start(id: UUID, command: RegisteredCommand, value: CommandValue, problems: dict[str, str]) -> None:
    """Records the command before it is sent. It stays `unknown` if the API stops before the answer."""
    sent_at = utcnow()
    records = [
        {
            "id": id,
            "device": device.id,
            "key": command.key,
            "value": value,
            "priority": command.priority,
            "sent_at": sent_at,
            "outcome": Outcome.FAILED if device.id in problems else Outcome.UNKNOWN,
            "error": problems.get(device.id),
        }
        for device in command.devices
    ]
    journal.write(insert(CommandRecord).values(records))


async def _execute(id: UUID, link: DeviceLink, command: RegisteredCommand, value: CommandValue) -> tuple[Outcome, str | None]:
    """Sends the command to one device. Returns how it ended, and what went wrong."""
    result, problem = await _ask(str(id), link, command, value)
    if result is None:
        outcome, error = Outcome.UNKNOWN, problem
    else:
        outcome, error = (Outcome.SUCCEEDED, None) if result.ok else (Outcome.FAILED, result.error)
    record_end(id, link.device_id, outcome, error, utcnow() if result else None)
    return outcome, error


async def _ask(id: str, link: DeviceLink, command: RegisteredCommand, value: CommandValue) -> tuple[CommandResult | None, str]:
    """Returns the answer of the device, or None and why there is none."""
    answer = link.pending[id] = asyncio.get_running_loop().create_future()
    message = {"id": id, "name": command.key, "value": value, "priority": command.priority, "start_within": START_WITHIN_SECONDS}
    try:
        async with asyncio.timeout(COMMAND_TIMEOUT_SECONDS):
            await link.socket.send_text(json.dumps({"command": message}))
            return await answer, "the connection was lost before it answered"
    except TimeoutError:
        return None, "did not answer in time"
    except (WebSocketDisconnect, RuntimeError):  # what Starlette raises when the connection is already closed
        return None, "the connection was lost before it answered"
    finally:
        del link.pending[id]
