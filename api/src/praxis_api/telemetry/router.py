import asyncio
import json
import logging
import os
import time
from collections.abc import Mapping
from typing import Annotated
from urllib.parse import urlsplit

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect
from pydantic import AwareDatetime, BaseModel, ValidationError
from sqlalchemy import text

from praxis_api.nodes.router import SessionDep
from praxis_api.telemetry.hub import DeviceLink, Reading, hub
from praxis_api.telemetry.models import Channel, ChannelKey, DeviceId, Frame, Sample
from praxis_api.telemetry.recorder import recorder

logger = logging.getLogger("uvicorn.error")

MAX_FRAME_CHARS = 1_000_000
# Both sides send something every second. Longer silence means the connection is dead, even if it still looks open.
SILENCE_SECONDS = 5
HEARTBEAT_SECONDS = 1
LIVE_INTERVAL_SECONDS = 0.02  # at most 50 updates per second, so that devices sending 20 per second do not lose any in between
# Pages that may read live values. Browsers do not protect WebSockets from other sites, so the API has to.
def _normalize_origin(raw: str, *, default_scheme: str | None = None, strip_coolify_port: bool = False) -> str | None:
    value = raw.strip().rstrip("/")
    if not value:
        return None
    if "://" not in value:
        if not default_scheme or any(ch.isspace() for ch in value) or "/" in value:
            return None
        value = f"{default_scheme}://{value}"
    parsed = urlsplit(value)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return None
    netloc = parsed.netloc
    if strip_coolify_port and parsed.scheme == "https" and parsed.port == 3000 and parsed.hostname:
        netloc = f"[{parsed.hostname}]" if ":" in parsed.hostname else parsed.hostname
    return f"{parsed.scheme}://{netloc}"


def _allowed_origins(env: Mapping[str, str] = os.environ) -> set[str]:
    raw = env.get("ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
    origins = {origin for item in raw.split(",") if (origin := _normalize_origin(item, default_scheme="https"))}
    for key in ("SERVICE_URL_WEB_3000", "SERVICE_URL_WEB"):
        for item in env.get(key, "").split(","):
            if origin := _normalize_origin(item, strip_coolify_port=True):
                origins.add(origin)
    for key in ("SERVICE_FQDN_WEB_3000", "SERVICE_FQDN_WEB"):
        for item in env.get(key, "").split(","):
            if origin := _normalize_origin(item, default_scheme="https", strip_coolify_port=True):
                origins.add(origin)
    return origins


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
                    hub.publish(link, frame.values, frame.time)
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
