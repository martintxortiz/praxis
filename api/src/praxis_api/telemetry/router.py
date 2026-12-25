import asyncio
import json
import logging
import os
import time
from typing import Annotated

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect
from pydantic import AwareDatetime, BaseModel, ValidationError
from sqlalchemy import text

from praxis_api.nodes.router import SessionDep
from praxis_api.telemetry.hub import DeviceLink, hub
from praxis_api.telemetry.models import Channel, ChannelKey, DeviceId, Frame, Sample, Value
from praxis_api.telemetry.recorder import recorder

logger = logging.getLogger("uvicorn.error")

MAX_FRAME_CHARS = 1_000_000
# Both sides send something every second. Longer silence means the connection is dead, even if it still looks open.
SILENCE_SECONDS = 5
HEARTBEAT_SECONDS = 1
LIVE_INTERVAL_SECONDS = 0.05  # 20 updates per second
# Pages that may read live values. Browsers do not protect WebSockets from other sites, so the API has to.
ALLOWED_ORIGINS = set(os.getenv("ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(","))

telemetry_router = APIRouter()


@telemetry_router.websocket("/ws/ingest/{device_id}")
async def ingest(socket: WebSocket, device_id: DeviceId, live_from: int = 0) -> None:
    """Receives the frames of a device, and answers `{"ack": seq}` once everything up to `seq` is stored.

    Frames before `live_from` were measured while the device was offline: they are stored, but not shown as live.
    """
    if "origin" in socket.headers:  # a web page, not a device
        return await socket.close(1008)
    await socket.accept()
    link = DeviceLink(device_id)
    acks = asyncio.create_task(_send_acks(socket, link))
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
                    frame = Frame.model_validate_json(message)
                except ValidationError as error:
                    problem = error.errors(include_url=False, include_context=False, include_input=False)[0]
                    logger.error("Device %s sent an invalid frame: %s", device_id, problem)
                    await socket.send_json({"error": problem})
                    continue
                if frame.seq < live_from:
                    while recorder.is_full:
                        await asyncio.sleep(LIVE_INTERVAL_SECONDS)
                else:
                    hub.publish(link, frame.values)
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
        hub.drop(link)
        logger.warning("Device %s %s", device_id, reason)
    if reason != "disconnected":
        await socket.close(1008, reason)


async def _send_acks(socket: WebSocket, link: DeviceLink) -> None:
    while True:
        await link.stored.wait()
        link.stored.clear()
        await socket.send_json({"ack": link.stored_seq})


class Subscription(BaseModel):
    channels: list[str]


@telemetry_router.websocket("/ws/live")
async def live(socket: WebSocket) -> None:
    """Sends current values to a viewer: `{"values": {key: value}}` with only what changed, at a fixed rate.

    The viewer sends `{"channels": [key]}` to choose the channels, which replaces its previous choice.
    `"treeChanged": true` is added when a device added channels to the tree.
    """
    if socket.headers.get("origin") not in ALLOWED_ORIGINS:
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
            changed: dict[str, Value] = {}
            if hub.version > sent_version:
                changed = {
                    channel: reading.value
                    for channel in channels
                    if (reading := hub.latest.get(channel)) and reading.version > sent_version
                }
                sent_version = hub.version
            message: dict[str, object] = {"values": changed}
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
):
    """Recorded samples between two times, newest first. Booleans are stored as 1 and 0."""
    return session.connection().execute(
        text("""
            SELECT time, coalesce(to_jsonb(text), to_jsonb(value)) AS value FROM sample
            WHERE channel = :key AND time >= coalesce(:start, '-infinity'::timestamptz) AND time <= coalesce(:end, 'infinity'::timestamptz)
            ORDER BY time DESC LIMIT :limit
        """),
        {"key": key, "start": start, "end": end, "limit": limit},
    ).mappings().all()
