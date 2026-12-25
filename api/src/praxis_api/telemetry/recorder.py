import asyncio
import logging

from sqlmodel import Session, col, select

from praxis_api.db.engine import engine
from praxis_api.nodes.models import Node, NodeType, Tree
from praxis_api.telemetry.hub import DeviceLink, hub
from praxis_api.telemetry.models import Frame

logger = logging.getLogger("uvicorn.error")

MAX_QUEUED_SAMPLES = 1_000_000  # roughly 100 MB
BATCH_SAMPLES = 20_000
RETRY_SECONDS = 1

INSERT_SAMPLES = """
INSERT INTO sample (time, channel, value, text, device)
SELECT 'epoch'::timestamptz + us * '1 microsecond'::interval, channel, value, text, device
FROM unnest(%s::bigint[], %s::text[], %s::float8[], %s::text[], %s::text[]) AS row (us, channel, value, text, device)
ON CONFLICT DO NOTHING
"""


class Recorder:
    """Stores frames in the order they arrive. A frame is confirmed to its device only once it is committed."""

    def __init__(self) -> None:
        self.is_storing = True
        self.queued_samples = 0  # including the batch that is being stored
        self._queue: asyncio.Queue[tuple[DeviceLink, Frame]] = asyncio.Queue()
        self._registered: set[str] = set()

    @property
    def is_full(self) -> bool:
        return self.queued_samples >= MAX_QUEUED_SAMPLES

    @property
    def has_caught_up(self) -> bool:
        return self.queued_samples < MAX_QUEUED_SAMPLES / 2

    def add(self, link: DeviceLink, frame: Frame) -> None:
        self.queued_samples += len(frame.values)
        self._queue.put_nowait((link, frame))

    async def run(self) -> None:
        while True:
            batch = [await self._queue.get()]
            samples = len(batch[0][1].values)
            while samples < BATCH_SAMPLES and not self._queue.empty():
                batch.append(self._queue.get_nowait())
                samples += len(batch[-1][1].values)

            # Never gives up on a batch: frames are checked on arrival, so a failure is the database's and not theirs.
            while True:
                try:
                    has_changed_tree = await asyncio.to_thread(self._store, batch)
                    break
                except Exception:
                    self.is_storing = False
                    logger.exception("Could not store %d samples, trying again", samples)
                    await asyncio.sleep(RETRY_SECONDS)
            self.is_storing = True
            self.queued_samples -= samples
            if has_changed_tree:
                hub.tree_version += 1
            for link, frame in batch:
                link.confirm(frame.seq)

    def _store(self, batch: list[tuple[DeviceLink, Frame]]) -> bool:
        rows = [
            (frame.time // 1000, channel, None, value, link.device_id)
            if isinstance(value, str)
            else (frame.time // 1000, channel, value if value is None else float(value), None, link.device_id)
            for link, frame in batch
            for channel, value in frame.values.items()
        ]
        devices = {channel: device for _, channel, _, _, device in rows if channel not in self._registered}
        units: dict[str, str] = {}
        for link, frame in batch:
            for channel, definition in frame.channels.items():
                devices[channel] = link.device_id
                units[channel] = definition.unit
        if not rows and not devices:
            return False
        with Session(engine) as session:
            has_changed_tree = bool(devices) and _update_tree(session, devices, units)
            if rows:
                columns = tuple(list(column) for column in zip(*rows, strict=True))
                session.connection().exec_driver_sql(INSERT_SAMPLES, columns)
            session.commit()
        self._registered |= devices.keys()
        return has_changed_tree


def _update_tree(session: Session, devices: dict[str, str], units: dict[str, str]) -> bool:
    """Makes the Channels tree match what devices defined. Returns whether anything changed.

    New channels go in a folder named after their device. Where a channel is, and whether it is archived, is up to the user.
    """
    key = col(Node.content)["key"].as_string()
    existing = session.exec(select(Node).where(key.in_(devices))).all()
    has_changes = False
    for node in existing:
        channel = node.content["key"]
        unit = units.get(channel) or node.content.get("unit")
        if channel in units and (node.name, node.content.get("unit")) != (channel, unit):
            node.name = channel
            node.content = {**node.content, "unit": unit}
            has_changes = True

    root = session.exec(select(Node).where(Node.type == NodeType.ROOT, Node.name == Tree.CHANNELS)).one()
    folders: dict[str, Node] = {}
    for channel in sorted(devices.keys() - {node.content["key"] for node in existing}):
        device = devices[channel]
        if device not in folders:
            folder = session.exec(
                select(Node).where(
                    Node.type == NodeType.GROUP, Node.name == device, Node.parent_id == root.id, col(Node.archived).is_(False)
                )
            ).first()
            if folder is None:
                folder = Node(name=device, type=NodeType.GROUP, parent_id=root.id, created_by=device)
                session.add(folder)
                session.flush()
            folders[device] = folder
        content = {"key": channel, "unit": units.get(channel, "")}
        session.add(Node(name=channel, type=NodeType.DATA, parent_id=folders[device].id, content=content, created_by=device))
    return has_changes or bool(folders)


recorder = Recorder()
