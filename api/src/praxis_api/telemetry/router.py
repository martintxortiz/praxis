import asyncio
import json
import logging
import os
import time
from collections.abc import AsyncIterator
from typing import Annotated
from urllib.parse import urlsplit
from uuid import UUID

from fastapi import APIRouter, Depends, Query, WebSocket, WebSocketDisconnect
from pydantic import AwareDatetime, BaseModel, TypeAdapter, ValidationError
from sqlalchemy import text
from starlette.datastructures import Headers

from praxis_api.db.base import utcnow
from praxis_api.nodes.router import SessionDep
from praxis_api.telemetry.catalog import catalog
from praxis_api.telemetry.clock import ClockWatch
from praxis_api.telemetry.events import events
from praxis_api.telemetry.hub import DeviceLink, Viewer, hub
from praxis_api.telemetry.journal import Outcome, record_end
from praxis_api.telemetry.models import (
    MAX_FRAME_CHARS,
    Announcement,
    Channel,
    ChannelKey,
    CommandResult,
    DeviceId,
    Frame,
    Level,
    ResultMessage,
    Sample,
)
from praxis_api.telemetry.recorder import recorder

logger = logging.getLogger("uvicorn.error")

# Only the two simulators can accept commands by default. Praxis does not authenticate devices or users yet.
COMMAND_DEVICES = {id.strip() for id in os.environ.get("COMMAND_DEVICES", "1000000001,1000000002").split(",")}
CommandMessage: TypeAdapter[Announcement | ResultMessage] = TypeAdapter(Announcement | ResultMessage)
# Both sides send something every second. Longer silence means the connection is dead, even if it still looks open.
SILENCE_SECONDS = 5
HEARTBEAT_SECONDS = 1
MAX_REFUSAL_LENGTH = 500  # in an event, because every viewer gets it. The log has all of it.
# How many history requests run at once. The others wait, so that slow ones leave connections for everything else.
HISTORY_TURNS = asyncio.Semaphore(8)
LIVE_INTERVAL_SECONDS = 0.02  # at most 50 updates per second, so that devices sending 20 per second do not lose any in between


def _is_own_page(headers: Headers) -> bool:
    """Whether a page of Praxis itself opens the WebSocket. Browsers do not protect those from other sites, so the API has to.

    The page and the API have the same address for the browser. A proxy in between passes that on as X-Forwarded-Host.
    """
    page = urlsplit(headers.get("origin", "")).netloc.lower()
    return page != "" and page in {headers.get("host", "").lower(), headers.get("x-forwarded-host", "").lower()}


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
async def ingest(
    socket: WebSocket, device_id: DeviceId, live_from: int = 0, session: Annotated[str, Query(max_length=64)] = ""
) -> None:
    """Receives the frames of a device, and answers `{"ack": seq}` once everything up to `seq` is stored.

    Frames before `live_from` were measured while the device was offline: they are stored, but not shown as live.
    `session` is different every time the program on the device starts. With it, missing frames are noticed, see `gaps.py`.
    A device that takes commands also sends `{"commands": {name: {"type": "bool"}}}` when it connects. It then gets
    `{"command": {"id", "name", "value", "priority", "start_within"}}`, and answers `{"result": {"id", "ok", "error"}}`.
    """
    if "origin" in socket.headers:  # a web page, not a device
        return await socket.close(1008)
    await socket.accept()
    link = DeviceLink(device_id, socket, session)
    hub.join(link)
    acks = asyncio.create_task(_send_acks(socket, link))
    clock = ClockWatch(device_id)
    logger.info("Device %s connected", device_id)
    events.add(Level.INFO, f"{catalog.device_name(device_id)} connected")
    reason = "disconnected"
    skips_storing = False
    try:
        while True:
            async with asyncio.timeout(SILENCE_SECONDS):
                message = await socket.receive_text()
                if len(message) > MAX_FRAME_CHARS:
                    # Only refuses this frame. Without the connection, the device would send the same one again forever.
                    logger.error("Device %s sent a frame of %d characters, which is too big", device_id, len(message))
                    await socket.send_json({"error": f"A frame can have at most {MAX_FRAME_CHARS} characters"})
                    continue
                try:
                    frame = _parse(message)
                except ValidationError as error:
                    problem = error.errors(include_url=False, include_context=False, include_input=False)[0]
                    logger.error("Device %s sent an invalid frame: %s", device_id, problem)
                    await socket.send_json({"error": problem})
                    continue
                if not isinstance(frame, Frame):
                    if refusal := _receive_command_message(link, frame, len(message)):
                        await socket.send_json({"error": refusal})
                    continue
                is_live = frame.seq >= live_from
                if refusal := hub.refuse(link, frame, is_live):
                    logger.error("Device %s sent values that are not stored: %s", device_id, refusal)
                    events.add(Level.WARNING, f"{catalog.device_name(device_id)} sent values that are not stored: {refusal[:MAX_REFUSAL_LENGTH]}")
                    await socket.send_json({"error": refusal})
                events.receive(link, frame, is_live)
                if not is_live:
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
                    recorder.add(link, frame, len(message))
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


def _receive_command_message(link: DeviceLink, message: Announcement | ResultMessage, characters: int) -> str | None:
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
    recorder.add(link, message, characters)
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

    A channel that changed more than once since the last message also has `"peaks": {key: [[Unix ms, value]]}`, with the lowest
    and highest of the values in between. A channel whose value did not just arrive also has `"ages": {key: ms}`: how long ago the
    API received it. That happens when a viewer chooses a channel that is not being updated.

    The viewer sends `{"channels": [key]}` to choose the channels, which replaces its previous choice.
    `"treeChanged": true` is added when a device added channels to the tree.
    `"events"` has the newest events and every active one, and `"systems"` every system that has events defined, see `events.py`.
    They are in the first message, and again after a change.
    """
    if not _is_own_page(socket.headers):
        logger.warning("Rejected live WebSocket from origin %r", socket.headers.get("origin"))
        return await socket.close(1008)
    await socket.accept()
    viewer = Viewer()

    async def receive_subscriptions() -> None:
        try:
            while True:
                hub.show(viewer, Subscription.model_validate_json(await socket.receive_text()).channels)
        except (WebSocketDisconnect, ValidationError, KeyError):
            return

    receiving = asyncio.create_task(receive_subscriptions())
    tree_version = hub.tree_version
    events_version: int | None = None
    sent_at = 0.0
    try:
        while not receiving.done():
            changed, viewer.changes = viewer.changes, {}
            message: dict[str, object] = {"values": {channel: readings[-1].value for channel, readings in changed.items()}}
            if changed:
                message["times"] = {channel: _milliseconds(readings[-1].time) for channel, readings in changed.items()}
            now = time.monotonic()
            if ages := {
                channel: round((now - readings[-1].received_at) * 1000)
                for channel, readings in changed.items()
                if now - readings[-1].received_at >= HEARTBEAT_SECONDS
            }:
                message["ages"] = ages
            if peaks := {
                channel: [(_milliseconds(reading.time), reading.value) for reading in readings[:-1]]
                for channel, readings in changed.items()
                if len(readings) > 1
            }:
                message["peaks"] = peaks
            if hub.tree_version != tree_version:
                tree_version = hub.tree_version
                message["treeChanged"] = True
            if events.version != events_version:
                events_version = events.version
                message["events"] = events.messages()
                message["systems"] = events.systems
            if changed or len(message) > 1 or time.monotonic() - sent_at >= HEARTBEAT_SECONDS:
                async with asyncio.timeout(SILENCE_SECONDS):
                    await socket.send_text(json.dumps(message, separators=(",", ":")))
                sent_at = time.monotonic()
            await asyncio.wait({receiving}, timeout=LIVE_INTERVAL_SECONDS)
    except (WebSocketDisconnect, TimeoutError):
        pass
    finally:
        receiving.cancel()
        hub.show(viewer, [])


def _milliseconds(nanoseconds: int) -> float:
    return nanoseconds // 1000 / 1000  # with microseconds, to keep the order of samples that are close together


@telemetry_router.get("/channels", response_model=list[Channel], tags=["Channels"])
def list_channels(session: SessionDep):
    """Every channel that has recorded data, with its last sample."""
    return session.connection().execute(
        text("""
            SELECT DISTINCT ON (channel) channel AS key, device, time, coalesce(to_jsonb(text), to_jsonb(value)) AS value
            FROM sample ORDER BY channel DESC, time DESC -- the order of the primary key, so only the last samples are read
        """)
    ).mappings().all()


async def wait_for_turn() -> AsyncIterator[None]:
    async with HISTORY_TURNS:
        yield


@telemetry_router.get("/channels/{key}/history", response_model=list[Sample], tags=["Channels"], dependencies=[Depends(wait_for_turn)])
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
