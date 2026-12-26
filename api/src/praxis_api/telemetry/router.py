import asyncio
import json
import logging
import os
import time
from collections.abc import Mapping
from typing import Annotated
from urllib.parse import urlsplit
from uuid import UUID

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect
from pydantic import AwareDatetime, BaseModel, TypeAdapter, ValidationError
from sqlalchemy import text

from praxis_api.db.base import utcnow
from praxis_api.nodes.router import SessionDep
from praxis_api.telemetry.clock import ClockWatch
from praxis_api.telemetry.hub import DeviceLink, Reading, hub
from praxis_api.telemetry.journal import Outcome, record_end
from praxis_api.telemetry.models import Announcement, Channel, ChannelKey, CommandResult, DeviceId, Frame, ResultMessage, Sample
from praxis_api.telemetry.recorder import recorder

logger = logging.getLogger("uvicorn.error")

MAX_FRAME_CHARS = 1_000_000
# The IDs of the devices that may take commands: the simulator, unless set otherwise. Devices and users are not authenticated yet,
# so real hardware has to wait.
COMMAND_DEVICES = {id.strip() for id in os.environ.get("COMMAND_DEVICES", "1000000001").split(",")}
CommandMessage: TypeAdapter[Announcement | ResultMessage] = TypeAdapter(Announcement | ResultMessage)
# Both sides send something every second. Longer silence means the connection is dead, even if it still looks open.
SILENCE_SECONDS = 5
HEARTBEAT_SECONDS = 1
LIVE_INTERVAL_SECONDS = 0.02  # at most 50 updates per second, so that devices sending 20 per second do not lose any in between


def _origin(address: str) -> str | None:
    """The part of an address that browsers send as the origin. HTTPS unless given."""
    address = address.strip()
    url = urlsplit(address if "://" in address else f"https://{address}")
    return f"{url.scheme}://{url.netloc.lower()}" if url.scheme in {"http", "https"} and url.netloc else None


def _allowed_origins(env: Mapping[str, str] = os.environ) -> set[str]:
    """Pages that may read live values. Browsers do not protect WebSockets from other sites, so the API has to."""
    configured = env.get("ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",")
    origins = {_origin(address) for address in configured}
    for key in ("SERVICE_URL_WEB_3000", "SERVICE_URL_WEB", "SERVICE_FQDN_WEB_3000", "SERVICE_FQDN_WEB"):  # set by Coolify
        for address in env.get(key, "").split(","):
            origin = _origin(address)
            # With HTTPS its proxy answers, and port 3000 only exists behind that.
            origins.add(origin.removesuffix(":3000") if origin and origin.startswith("https:") else origin)
    return {origin for origin in origins if origin}


ALLOWED_ORIGINS = _allowed_origins()

HISTORY = """
SELECT time, coalesce(to_jsonb(text), to_jsonb(value)) AS value FROM sample
WHERE channel = :key AND time >= coalesce(:start, '-infinity'::timestamptz) AND time <= coalesce(:end, 'infinity'::timestamptz)
ORDER BY time DESC LIMIT :limit
"""
# first(time, value) is the time of the lowest value. There is none when a step only has invalid readings, which stays visible as a null.
SAMPLED_HISTORY = """
SELECT DISTINCT unnest(ARRAY[coalesce(first(time, value), min(time)), coalesce(last(time, value), min(time))]) AS time,
    unnest(ARRAY[min(value), max(value)]) AS value
FROM sample
WHERE channel = :key AND time >= coalesce(:start, '-infinity'::timestamptz) AND time <= coalesce(:end, 'infinity'::timestamptz)
GROUP BY time_bucket(make_interval(secs => :step), time)
ORDER BY time DESC LIMIT :limit
"""

telemetry_router = APIRouter()


@telemetry_router.websocket("/ws/ingest/{device_id}")
async def ingest(socket: WebSocket, device_id: DeviceId, live_from: int = 0) -> None:
    """Receives the frames of a device, and answers `{"ack": seq}` once everything up to `seq` is stored.

    Frames before `live_from` were measured while the device was offline: they are stored, but not shown as live.
    A device that takes commands also sends `{"commands": {name: {"type": "bool"}}}` when it connects. It then gets
    `{"command": {"id", "name", "value", "priority", "start_within"}}`, and answers `{"result": {"id", "ok", "error"}}`.
    """
    if "origin" in socket.headers:  # a web page, not a device
        return await socket.close(1008)
    await socket.accept()
    link = DeviceLink(device_id, socket)
    acks = asyncio.create_task(_send_acks(socket, link))
    clock = ClockWatch(device_id)
    logger.info("Device %s connected", device_id)
    reason = "disconnected"
    skips_storing = False
    try:
        while True:
            async with asyncio.timeout(SILENCE_SECONDS):
                message = await socket.receive_text()
                if len(message) > MAX_FRAME_CHARS:
                    reason = "sent a frame that is too big"
                    break
                try:
                    frame = _parse(message)
                except ValidationError as error:
                    problem = error.errors(include_url=False, include_context=False, include_input=False)[0]
                    logger.error("Device %s sent an invalid frame: %s", device_id, problem)
                    await socket.send_json({"error": problem})
                    continue
                if not isinstance(frame, Frame):
                    if refusal := _receive_command_message(link, frame):
                        await socket.send_json({"error": refusal})
                    continue
                if frame.seq < live_from:
                    while recorder.is_full:
                        await asyncio.sleep(LIVE_INTERVAL_SECONDS)
                else:
                    hub.publish(link, frame.values, frame.time)
                    clock.add(frame.time)
                    # Trouble with the database must not stop the live values. Frames that are skipped here are not
                    # confirmed, so the device still has them, and sends them again when it reconnects.
                    skips_storing = skips_storing or recorder.is_full
                    if skips_storing and recorder.has_caught_up:
                        reason = "has to resend what could not be stored"
                        break
                if not skips_storing:
                    recorder.add(link, frame)
    except WebSocketDisconnect:
        pass
    except KeyError:
        reason = "sent a binary message instead of text"
    except TimeoutError:
        reason = "went silent, or the database is too far behind"
    finally:
        acks.cancel()
        clock.stop()
        hub.drop(link)
        logger.warning("Device %s %s", device_id, reason)
    if reason != "disconnected":
        await socket.close(1008, reason)


def _parse(message: str) -> Frame | Announcement | ResultMessage:
    try:
        return Frame.model_validate_json(message)
    except ValidationError as error:
        try:
            return CommandMessage.validate_json(message)
        except ValidationError:
            raise error from None


def _receive_command_message(link: DeviceLink, message: Announcement | ResultMessage) -> str | None:
    """Handles what a device sends about commands. Returns why it is refused, or None."""
    if isinstance(message, ResultMessage):
        if not link.finish(message.result.id, message.result):
            logger.warning("Device %s answered a command that nobody waits for anymore: %s", link.device_id, message.result)
            _record_late_result(link, message.result)
        return None
    if link.device_id not in COMMAND_DEVICES:
        return f"The device {link.device_id} is not in COMMAND_DEVICES, so it cannot take commands"
    link.commands = {name: definition.type for name, definition in message.commands.items()}
    hub.commandable[link.device_id] = link
    recorder.register(link, message)
    return None


def _record_late_result(link: DeviceLink, result: CommandResult) -> None:
    try:
        id = UUID(result.id)
    except ValueError:
        return  # not an id that we gave out
    record_end(id, link.device_id, Outcome.SUCCEEDED if result.ok else Outcome.FAILED, result.error, utcnow())


async def _send_acks(socket: WebSocket, link: DeviceLink) -> None:
    while True:
        await link.stored.wait()
        link.stored.clear()
        await socket.send_json({"ack": link.stored_seq})


class Subscription(BaseModel):
    channels: list[str]


@telemetry_router.websocket("/ws/live")
async def live(socket: WebSocket) -> None:
    """Sends current values to a viewer: `{"values": {key: value}, "times": {key: Unix ms}}` with only what changed, at a fixed rate.

    The viewer sends `{"channels": [key]}` to choose the channels, which replaces its previous choice.
    `"treeChanged": true` is added when a device added channels to the tree.
    """
    origin = socket.headers.get("origin")
    if origin not in ALLOWED_ORIGINS:
        logger.warning("Rejected live WebSocket from origin %r", origin)
        return await socket.close(1008)
    await socket.accept()
    channels: list[str] = []
    sent_version = 0

    async def receive_subscriptions() -> None:
        nonlocal channels, sent_version
        try:
            while True:
                channels = Subscription.model_validate_json(await socket.receive_text()).channels
                sent_version = 0  # send the current value of all of them
        except (WebSocketDisconnect, ValidationError, KeyError):
            return

    receiving = asyncio.create_task(receive_subscriptions())
    tree_version = hub.tree_version
    sent_at = 0.0
    try:
        while not receiving.done():
            changed: dict[str, Reading] = {}
            if hub.version > sent_version:
                changed = {
                    channel: reading
                    for channel in channels
                    if (reading := hub.latest.get(channel)) and reading.version > sent_version
                }
                sent_version = hub.version
            message: dict[str, object] = {"values": {channel: reading.value for channel, reading in changed.items()}}
            if changed:
                message["times"] = {channel: reading.time // 1_000_000 for channel, reading in changed.items()}
            if hub.tree_version != tree_version:
                tree_version = hub.tree_version
                message["treeChanged"] = True
            if changed or len(message) > 1 or time.monotonic() - sent_at >= HEARTBEAT_SECONDS:
                async with asyncio.timeout(SILENCE_SECONDS):
                    await socket.send_text(json.dumps(message, separators=(",", ":")))
                sent_at = time.monotonic()
            await asyncio.wait({receiving}, timeout=LIVE_INTERVAL_SECONDS)
    except (WebSocketDisconnect, TimeoutError):
        pass
    finally:
        receiving.cancel()


@telemetry_router.get("/channels", response_model=list[Channel], tags=["Channels"])
def list_channels(session: SessionDep):
    """Every channel that has recorded data, with its last sample."""
    return session.connection().execute(
        text("""
            SELECT DISTINCT ON (channel) channel AS key, device, time, coalesce(to_jsonb(text), to_jsonb(value)) AS value
            FROM sample ORDER BY channel DESC, time DESC -- the order of the primary key, so only the last samples are read
        """)
    ).mappings().all()


@telemetry_router.get("/channels/{key}/history", response_model=list[Sample], tags=["Channels"])
def channel_history(
    key: ChannelKey,
    session: SessionDep,
    start: AwareDatetime | None = None,
    end: AwareDatetime | None = None,
    limit: Annotated[int, Query(ge=1, le=10_000)] = 1000,
    step: Annotated[float | None, Query(ge=0.001, le=86_400)] = None,
):
    """Recorded samples between two times, newest first. Booleans are stored as 1 and 0.

    With `step`, only the lowest and highest number in every `step` seconds, so that a chart of a long time still shows each peak.
    """
    query = SAMPLED_HISTORY if step else HISTORY
    return session.connection().execute(
        text(query), {"key": key, "start": start, "end": end, "limit": limit} | ({"step": step} if step else {})
    ).mappings().all()
