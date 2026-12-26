import asyncio
import logging

from sqlmodel import Session, col, select

from praxis_api.db.engine import engine
from praxis_api.nodes.models import DataType, Node, NodeType, Tree, find_device
from praxis_api.telemetry.catalog import catalog
from praxis_api.telemetry.hub import DeviceLink, hub
from praxis_api.telemetry.models import Announcement, ChannelDefinition, Frame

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
        self._queue: asyncio.Queue[tuple[DeviceLink, Frame | Announcement]] = asyncio.Queue()
        self._registered: set[str] = set()  # channels
        self._registered_devices: set[str] = set()

    @property
    def is_full(self) -> bool:
        return self.queued_samples >= MAX_QUEUED_SAMPLES

    @property
    def has_caught_up(self) -> bool:
        return self.queued_samples < MAX_QUEUED_SAMPLES / 2

    def add(self, link: DeviceLink, frame: Frame) -> None:
        self.queued_samples += len(frame.values)
        self._queue.put_nowait((link, frame))

    def register(self, link: DeviceLink, announcement: Announcement) -> None:
        """Adds the commands of a device to the tree. In the same queue as frames, so that both never create the same folder."""
        self._queue.put_nowait((link, announcement))

    async def run(self) -> None:
        while True:
            batch = [await self._queue.get()]
            samples = _count_samples(batch[0][1])
            while samples < BATCH_SAMPLES and not self._queue.empty():
                batch.append(self._queue.get_nowait())
                samples += _count_samples(batch[-1][1])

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
            for link, message in batch:
                if isinstance(message, Frame):
                    link.confirm(message.seq)

    def _store(self, messages: list[tuple[DeviceLink, Frame | Announcement]]) -> bool:
        batch = [(link, message) for link, message in messages if isinstance(message, Frame)]
        commands = {
            link.device_id: {name: definition.type for name, definition in message.commands.items()}
            for link, message in messages
            if isinstance(message, Announcement)
        }
        rows = [
            (frame.time // 1000, channel, None, value, link.device_id)
            if isinstance(value, str)
            else (frame.time // 1000, channel, value if value is None else float(value), None, link.device_id)
            for link, frame in batch
            for channel, value in frame.values.items()
        ]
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
        if not rows and not devices and not commands and not new_devices:
            return False
        with Session(engine) as session:
            has_changed_tree = _add_devices(session, new_devices)
            if devices and _update_tree(session, devices, definitions, types):
                has_changed_tree = True
            if commands and _update_commands(session, commands):
                has_changed_tree = True
            if rows:
                columns = tuple(list(column) for column in zip(*rows, strict=True))
                session.connection().exec_driver_sql(INSERT_SAMPLES, columns)
            session.commit()
            # When this fails, the whole batch is stored again, which is harmless. Then only `is_stale` still knows of the change.
            if has_changed_tree or catalog.is_stale:
                catalog.is_stale = True
                catalog.refresh(session)
                has_changed_tree = True
        # Devices that do not send types leave them open until there is a value, so those channels are looked at again.
        self._registered |= devices.keys() & types.keys()
        self._registered_devices |= new_devices
        return has_changed_tree


def _count_samples(message: Frame | Announcement) -> int:
    return len(message.values) if isinstance(message, Frame) else 0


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
    existing = session.exec(select(Node).where(key.in_(devices))).all()
    has_changes = False
    for node in existing:
        channel = node.content["key"]
        definition = definitions.get(channel)
        content = dict(node.content)
        if definition and definition.unit:
            content["unit"] = definition.unit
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
        session.add(Node(name=channel, type=NodeType.DATA, parent_id=folders[device].id, content=content, created_by=device))
    return has_changes or bool(folders)


def _update_commands(session: Session, announced: dict[str, dict[str, DataType]]) -> bool:
    """Lists on every command the devices that have it. `announced` has all the commands of each device that connected."""
    has_changes = False
    nodes = list(session.exec(select(Node).where(Node.type == NodeType.COMMAND)).all())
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
