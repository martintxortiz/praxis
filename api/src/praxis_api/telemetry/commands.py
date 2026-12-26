import asyncio
import json
import logging
import time
from enum import StrEnum
from typing import Annotated, NamedTuple
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, WebSocketDisconnect
from pydantic import BaseModel
from sqlmodel import Session, col, select

from praxis_api.nodes.models import DataType, Node, NodeType, Priority, find_device, lineage
from praxis_api.nodes.router import SessionDep
from praxis_api.telemetry.hub import DeviceLink, hub
from praxis_api.telemetry.models import ChannelKey, CommandValue

logger = logging.getLogger("uvicorn.error")

# A command that cannot start this soon is refused, because nobody expects it to still happen after that.
START_WITHIN_SECONDS = 3
# Longer, so that a device can still answer that a command came too late.
COMMAND_TIMEOUT_SECONDS = 5

commands_router = APIRouter(prefix="/commands", tags=["Commands"])


class Outcome(StrEnum):
    SUCCEEDED = "succeeded"  # the handler returned. What the hardware did is only visible in telemetry.
    FAILED = "failed"  # a handler failed, or a device did not get the command
    UNKNOWN = "unknown"  # sent, but there was no answer. It may or may not have been executed, or still be running.


class CommandRequest(BaseModel):
    value: CommandValue


class CommandResponse(BaseModel):
    id: str
    outcome: Outcome
    devices: int  # how many should have run it
    confirmed: int  # how many of those answered that they did
    error: str | None = None  # what went wrong, with the name of each device


class RegisteredCommand(NamedTuple):
    key: str
    type: DataType
    priority: Priority
    devices: dict[str, str]  # the names of the devices that should get it, by their id


async def arrival() -> float:
    return time.monotonic()


# ponytail: shares its threads and database connections with everything else, so many slow requests can make commands fail.
# Keep the commands in memory if that happens.
def find_command(key: ChannelKey, session: SessionDep) -> RegisteredCommand:
    nodes = session.exec(
        select(Node).where(Node.type == NodeType.COMMAND, col(Node.content)["key"].as_string() == key)
    ).all()
    # Whatever is inside an archived GROUP is archived along with it.
    available = [node.content for node in nodes if not _is_archived(session, node)]
    content = next((c for c in available if c.get("devices")), available[0] if available else None)
    if content is None:
        raise HTTPException(status_code=404, detail=f"There is no command {key}")
    devices: dict[str, str] = {}
    for id in content.get("devices", []):
        device = find_device(session, id)
        # An archived device was taken out of service, so nobody misses it. While it is connected it still gets commands.
        if device is None or id in hub.commandable or not _is_archived(session, device):
            devices[id] = device.name if device else id
    session.close()  # gives the database connection back, instead of keeping it while the devices work
    if not devices:
        raise HTTPException(status_code=409, detail=f"No device has registered {key}. Nothing was sent.")
    return RegisteredCommand(key, DataType(content["type"]), Priority(content.get("priority", Priority.NORMAL)), devices)


def _is_archived(session: Session, node: Node) -> bool:
    return any(parent.archived for parent in lineage(session, node))


@commands_router.post("/{key}", response_model=CommandResponse)
async def send_command(
    request: CommandRequest,
    arrived_at: Annotated[float, Depends(arrival)],  # first, so that it includes the time that finding the command takes
    command: Annotated[RegisteredCommand, Depends(find_command)],
):
    """Sends a value to every device that registered the command, all at the same time, and waits for their answers.

    An error status (4xx) means that nothing was sent. Otherwise `outcome` tells how it went, and only is `succeeded` when
    every device confirmed. A device that is not connected does not stop the others. Commands are never sent twice.
    """
    if not command.type.accepts(request.value):
        raise HTTPException(status_code=422, detail=f"{command.key} takes a {command.type} value. Nothing was sent.")
    links: list[tuple[str, DeviceLink]] = []  # with the name of the device, which another device may have too
    problems: list[str] = []
    for id, name in command.devices.items():
        link = hub.commandable.get(id)
        if link is None:
            problems.append(f"{name} is not connected.")
        elif link.commands.get(command.key) != command.type:
            problems.append(f"{name} does not have this command as {command.type}.")
        else:
            links.append((name, link))
    if not links:
        raise HTTPException(status_code=409, detail=f"{' '.join(problems)} Nothing was sent.")
    if time.monotonic() - arrived_at > START_WITHIN_SECONDS:
        raise HTTPException(status_code=409, detail="The API was too busy. Nothing was sent.")

    id = str(uuid4())
    results = await asyncio.gather(*(_execute(id, link, command, request.value) for _, link in links))
    outcomes = {outcome for outcome, _ in results}
    if problems or Outcome.FAILED in outcomes:
        outcome = Outcome.FAILED
    else:
        outcome = Outcome.UNKNOWN if Outcome.UNKNOWN in outcomes else Outcome.SUCCEEDED
    problems += [
        f"{name}: {(error or 'failed').rstrip('.')}."
        for (name, _), (result, error) in zip(links, results, strict=True)
        if result != Outcome.SUCCEEDED
    ]
    confirmed = sum(result == Outcome.SUCCEEDED for result, _ in results)
    error = " ".join(problems) or None
    logger.info("Command %s (%s): %s = %r %s (%s)", id, command.priority, command.key, request.value, outcome, error)
    return CommandResponse(id=id, outcome=outcome, devices=len(command.devices), confirmed=confirmed, error=error)


async def _execute(id: str, link: DeviceLink, command: RegisteredCommand, value: CommandValue) -> tuple[Outcome, str | None]:
    """Sends the command to one device. Returns how it ended, and what went wrong."""
    answer = link.pending[id] = asyncio.get_running_loop().create_future()
    try:
        async with asyncio.timeout(COMMAND_TIMEOUT_SECONDS):
            message = {
                "id": id,
                "name": command.key,
                "value": value,
                "priority": command.priority,
                "start_within": START_WITHIN_SECONDS,
            }
            await link.socket.send_text(json.dumps({"command": message}))
            result = await answer
    except TimeoutError:
        return Outcome.UNKNOWN, "did not answer in time"
    except (WebSocketDisconnect, RuntimeError):  # what Starlette raises when the connection is already closed
        result = None
    finally:
        del link.pending[id]
    if result is None:
        return Outcome.UNKNOWN, "the connection was lost before it answered"
    return (Outcome.SUCCEEDED, None) if result.ok else (Outcome.FAILED, result.error)
