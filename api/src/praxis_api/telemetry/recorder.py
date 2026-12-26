import asyncio
import logging
import time
from collections.abc import Callable
from datetime import datetime

from psycopg.errors import UniqueViolation
from sqlalchemy import ARRAY, String, any_, cast
from sqlalchemy.exc import DataError, IntegrityError, SQLAlchemyError
from sqlmodel import Session, col, select

from praxis_api.db.engine import engine
from praxis_api.nodes.models import DataType, Node, NodeType, Tree, find_device
from praxis_api.telemetry.catalog import catalog
from praxis_api.telemetry.events import events
from praxis_api.telemetry.gaps import find_gaps
from praxis_api.telemetry.hub import DeviceLink, hub
from praxis_api.telemetry.models import Announcement, ChannelDefinition, Frame, Level, sample_time

logger = logging.getLogger("uvicorn.error")

MAX_QUEUED_BYTES = 250_000_000
# Roughly what a message takes in memory: a part for each message, and a part for each of its characters.
BYTES_PER_MESSAGE = 1000
BYTES_PER_CHARACTER = 6
BATCH_SAMPLES = 20_000
RETRY_SECONDS = 1
STUCK_SECONDS = 5  # a batch that takes longer means that the database does not answer

COPY_SAMPLES = "COPY sample (time, channel, value, text, device) FROM STDIN (FORMAT BINARY)"
SAMPLE_TYPES = ("timestamptz", "text", "float8", "text", "text")
INSERT_NEW_SAMPLES = """
INSERT INTO sample (time, channel, value, text, device)
SELECT * FROM unnest(%s::timestamptz[], %s::text[], %s::float8[], %s::text[], %s::text[])
ON CONFLICT DO NOTHING
"""

type Row = tuple[datetime, str, float | None, str | None, str]
type Gap = tuple[str, int, datetime | str, datetime]  # device, number of frames, and the time before and after them


class Recorder:
    """Stores frames in the order they arrive. A frame is confirmed to its device only once it is committed."""

    def __init__(self) -> None:
        self.queued_samples = 0  # including the batch that is being stored
        self._queued_bytes = 0
        self._has_failed = False
        self._storing_since: float | None = None
        self._queue: asyncio.Queue[tuple[DeviceLink, Frame | Announcement, int]] = asyncio.Queue()
        self._registered: set[str] = set()  # channels
        self._registered_devices: set[str] = set()

    @property
    def is_storing(self) -> bool:
        """False while the database refuses a batch, or does not answer."""
        is_stuck = self._storing_since is not None and time.monotonic() - self._storing_since > STUCK_SECONDS
        return not self._has_failed and not is_stuck

    @property
    def is_full(self) -> bool:
        return self._queued_bytes >= MAX_QUEUED_BYTES

    @property
    def has_caught_up(self) -> bool:
        return self._queued_bytes < MAX_QUEUED_BYTES / 2

    def add(self, link: DeviceLink, message: Frame | Announcement, characters: int) -> None:
        """Queues a message that was `characters` long. The commands of a device are in the same queue as frames, so that both
        never create the same folder."""
        size = BYTES_PER_MESSAGE + BYTES_PER_CHARACTER * characters
        self.queued_samples += _count_samples(message)
        self._queued_bytes += size
        self._queue.put_nowait((link, message, size))

    async def run(self) -> None:
        while True:
            link, message, size = await self._queue.get()
            batch, samples = [(link, message)], _count_samples(message)
            while samples < BATCH_SAMPLES and len(batch) < BATCH_SAMPLES and not self._queue.empty():
                link, message, more = self._queue.get_nowait()
                batch.append((link, message))
                samples += _count_samples(message)
                size += more

            # Never gives up on a batch: frames are checked on arrival, so a failure is the database's and not theirs.
            while True:
                self._storing_since = time.monotonic()
                try:
                    has_changed_tree, gaps = await asyncio.to_thread(self._store, batch)
                    break
                except Exception:
                    self._has_failed = True
                    logger.exception("Could not store %d samples, trying again", samples)
                    await asyncio.sleep(RETRY_SECONDS)
            self._has_failed = False
            self._storing_since = None
            self.queued_samples -= samples
            self._queued_bytes -= size
            if has_changed_tree:
                hub.tree_version += 1
            for device, frames, *_ in gaps:
                name = catalog.device_name(device)
                events.add(Level.WARNING, f"{frames} {'frame' if frames == 1 else 'frames'} of {name} did not arrive")
            for link, message in batch:
                if isinstance(message, Frame):
                    link.confirm(message.seq)

    def _store(self, messages: list[tuple[DeviceLink, Frame | Announcement]]) -> tuple[bool, list[Gap]]:
        """Returns whether the tree changed, and which frames turned out to be missing."""
        batch = [(link, message) for link, message in messages if isinstance(message, Frame)]
        commands = {
            link.device_id: {name: definition.type for name, definition in message.commands.items()}
            for link, message in messages
            if isinstance(message, Announcement)
        }
        rows: list[Row] = []
        for link, frame in batch:
            measured_at = sample_time(frame.time)
            for channel, value in frame.values.items():
                if isinstance(value, str):
                    rows.append((measured_at, channel, None, value, link.device_id))
                else:
                    rows.append((measured_at, channel, value if value is None else float(value), None, link.device_id))
        devices = {channel: device for _, channel, _, _, device in rows if channel not in self._registered}
        definitions: dict[str, ChannelDefinition] = {}
        types: dict[str, DataType] = {}
        for link, frame in batch:
            for channel, definition in frame.channels.items():
                devices[channel] = link.device_id
                definitions[channel] = definition
            for channel, value in frame.values.items():
                if channel in devices and channel not in types and value is not None:
                    types[channel] = DataType(type(value).__name__)
        types |= {channel: definition.type for channel, definition in definitions.items() if definition.type}
        new_devices = {link.device_id for link, _ in messages} - self._registered_devices
        with Session(engine) as session:
            has_changed_tree = _change_tree(session, lambda: _add_devices(session, new_devices))
            if devices and _change_tree(session, lambda: _update_tree(session, devices, definitions, types)):
                has_changed_tree = True
            if commands and _change_tree(session, lambda: _update_commands(session, commands)):
                has_changed_tree = True
            if rows:
                _store_samples(session, rows)
            gaps = [(gap.device, gap.frames, gap.after or "the start", gap.before) for gap in find_gaps(session, batch)]
            session.commit()
            for gap in gaps:
                logger.warning("Device %s: %d frames are missing between %s and %s", *gap)
            # When this fails, the whole batch is stored again, which is harmless. Then only `is_stale` still knows of the change.
            if has_changed_tree or catalog.is_stale:
                catalog.is_stale = True
                catalog.refresh(session)
                has_changed_tree = True
        # Devices that do not send types leave them open until there is a value, so those channels are looked at again.
        self._registered |= devices.keys() & types.keys()
        self._registered_devices |= new_devices
        return has_changed_tree, gaps


def _store_samples(session: Session, rows: list[Row]) -> None:
    """Stores samples, except those that are already stored."""
    connection = session.connection()
    try:
        # COPY is several times faster, but fails when any sample is already there. That is rare: only after a lost connection.
        with connection.begin_nested(), connection.connection.cursor() as cursor, cursor.copy(COPY_SAMPLES) as copy:
            copy.set_types(SAMPLE_TYPES)
            for row in rows:
                copy.write_row(row)
    except UniqueViolation:
        columns = tuple(list(column) for column in zip(*rows, strict=True))
        connection.exec_driver_sql(INSERT_NEW_SAMPLES, columns)


def _count_samples(message: Frame | Announcement) -> int:
    return len(message.values) if isinstance(message, Frame) else 0


def _change_tree(session: Session, change: Callable[[], bool]) -> bool:
    """Makes a change to the tree, and returns whether there was any. One that is not possible is skipped, because a problem with
    one node must never stop the samples of every device. Trouble with the database itself is raised, to try the batch again."""
    try:
        with session.begin_nested():
            return change()
    except Exception as error:
        if isinstance(error, SQLAlchemyError) and not isinstance(error, (DataError, IntegrityError)):
            raise
        logger.exception("Could not update the tree. The samples are stored without it")
        return False


def _add_devices(session: Session, ids: set[str]) -> bool:
    """Adds devices that connected without being created first, so that none can send data unseen. Returns whether there were any."""
    unknown = [id for id in sorted(ids) if find_device(session, id) is None]
    for id in unknown:
        root = _root(session, Tree.DEVICES)
        session.add(Node(name=f"Device {id}", type=NodeType.DEVICE, parent_id=root.id, content={"key": id}, created_by=id))
    return bool(unknown)


def _update_tree(
    session: Session, devices: dict[str, str], definitions: dict[str, ChannelDefinition], types: dict[str, DataType]
) -> bool:
    """Makes the Channels tree match what devices defined. Returns whether anything changed.

    `types` also has types that were guessed from a value. Those are only for channels without a type.

    New channels go in a folder named after their device. Where a channel is, and whether it is archived, is up to the user.
    """
    key = col(Node.content)["key"].as_string()
    is_known = key == any_(cast(list(devices), ARRAY(String)))  # one parameter, because PostgreSQL accepts at most 65,535
    existing = session.exec(select(Node).where(is_known).order_by(col(Node.id)).with_for_update(key_share=True)).all()
    has_changes = False
    for node in existing:
        channel = node.content["key"]
        definition = definitions.get(channel)
        content = dict(node.content)
        if definition and definition.unit:
            content["unit"] = definition.unit
        if definition:
            content.pop("event", None)
            content |= _event_content(definition)
        # A command with the same name keeps the type it is sent with.
        if node.type != NodeType.COMMAND and channel in types and ((definition and definition.type) or not content.get("type")):
            content["type"] = types[channel].value
        name = channel if definition else node.name
        if (node.name, node.content) != (name, content):
            node.name, node.content = name, content
            has_changes = True

    folders: dict[str, Node] = {}
    for channel in sorted(devices.keys() - {node.content["key"] for node in existing}):
        device = devices[channel]
        if device not in folders:
            folders[device] = _device_folder(session, device)
        content = {"key": channel, "unit": definitions[channel].unit if channel in definitions else ""}
        if channel in types:
            content["type"] = types[channel].value
        if channel in definitions:
            content |= _event_content(definitions[channel])
        session.add(Node(name=channel, type=NodeType.DATA, parent_id=folders[device].id, content=content, created_by=device))
    return has_changes or bool(folders)


def _event_content(definition: ChannelDefinition) -> dict[str, object]:
    return {"event": definition.event.model_dump(mode="json")} if definition.event else {}


def _update_commands(session: Session, announced: dict[str, dict[str, DataType]]) -> bool:
    """Lists on every command the devices that have it. `announced` has all the commands of each device that connected."""
    has_changes = False
    # Locked, so that nobody changes them between reading and writing. The order prevents a deadlock with `update_nodes`.
    query = select(Node).where(Node.type == NodeType.COMMAND).order_by(col(Node.id)).with_for_update(key_share=True)
    nodes = list(session.exec(query).all())
    for device, commands in sorted(announced.items()):
        for node in nodes:
            name, before = node.content.get("key"), node.content.get("devices", [])
            devices = [id for id in before if id != device]
            content = node.content
            if name in commands:
                content = content | {"type": commands[name].value, "devices": sorted([*devices, device])}
            elif device in before:  # the code of the device changed
                content = content | {"devices": devices}
            if node.content != content:
                node.content = content
                has_changes = True
        for name in sorted(commands.keys() - {node.content.get("key") for node in nodes}):
            content = {"key": name, "type": commands[name].value, "devices": [device]}
            folder = _device_folder(session, device)
            node = Node(name=name, type=NodeType.COMMAND, parent_id=folder.id, content=content, created_by=device)
            session.add(node)
            nodes.append(node)
            has_changes = True
    return has_changes


def _device_folder(session: Session, device: str) -> Node:
    """The folder for the channels of a device. Found by who created it, so that it can be renamed."""
    root = _root(session, Tree.CHANNELS)
    folder = session.exec(
        select(Node).where(
            Node.type == NodeType.GROUP, Node.created_by == device, Node.parent_id == root.id, col(Node.archived).is_(False)
        )
    ).first()
    if folder is None:
        known = find_device(session, device)
        folder = Node(name=known.name if known else device, type=NodeType.GROUP, parent_id=root.id, created_by=device)
        session.add(folder)
        session.flush()
    return folder


def _root(session: Session, tree: Tree) -> Node:
    return session.exec(select(Node).where(Node.type == NodeType.ROOT, Node.name == tree)).one()


recorder = Recorder()
