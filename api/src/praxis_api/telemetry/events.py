"""What happened, and what is wrong right now. An alert is an event of a higher level than `info`.

The events of devices are channels, see `EventDefinition`. Praxis itself adds the ones about devices and the database.
"""

from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import DateTime, insert, update
from sqlmodel import Field, Session, SQLModel, col, select

from praxis_api.db.base import utcnow
from praxis_api.telemetry.catalog import catalog
from praxis_api.telemetry.hub import DeviceLink
from praxis_api.telemetry.journal import journal, stored_as_text
from praxis_api.telemetry.models import EventDefinition, Frame, Level, sample_time

PRAXIS = "Praxis"  # the system of everything that Praxis itself noticed
MAX_RECENT = 100  # how many events viewers get. Active alerts are always among them.


class Event(SQLModel, table=True):
    """Something that happened at one moment, or that lasts until its cause is gone."""

    id: UUID = Field(default_factory=uuid4, primary_key=True)
    system: str
    level: Level = Field(sa_type=stored_as_text(Level))
    key: str = ""  # its channel, or what Praxis noticed. Only one event with the same key is active. Empty for a single moment.
    text: str
    # By the clock of the API, like `ended_at`. Only what happened while a device was offline has the time of the device.
    started_at: datetime = Field(sa_type=DateTime(timezone=True), index=True)
    ended_at: datetime | None = Field(default=None, sa_type=DateTime(timezone=True))  # empty while it is active


class EventLog:
    """The newest events and every active one. Kept in memory, so that alerts about the database still reach the viewers.

    Only use it from the event loop. The journal writes everything to the database in the background.
    """

    def __init__(self) -> None:
        self.version = 0  # goes up with every change
        self._recent: list[Event] = []  # from old to new
        self._active: dict[str, Event] = {}  # by key
        self.systems: list[str] = []  # those that have events defined, also when nothing happened
        self._definitions: dict[str, EventDefinition] = {}  # by channel, also of archived channels
        self._handled: dict[str, tuple[str, int]] = {}  # the session and `seq` of the last frame of each device

    def load(self, session: Session) -> None:
        """Continues where the API stopped, once the catalog is read. Events that are over end when their cause is checked again."""
        newest = select(Event).order_by(col(Event.started_at).desc()).limit(MAX_RECENT)
        active = session.exec(select(Event).where(col(Event.ended_at).is_(None))).all()
        events = {event.id: event for event in [*active, *session.exec(newest).all()]}
        session.expunge_all()
        self._recent = sorted(events.values(), key=lambda event: event.started_at)
        self._active = {event.key: event for event in active}
        self._definitions = dict(catalog.events)  # devices only send them when their program starts
        self.version += 1
        self.update_systems()

    def update_systems(self) -> None:
        """Call this after a definition changed, or when a channel may have been archived."""
        systems = sorted({event.system for channel, event in self._definitions.items() if channel not in catalog.archived_events})
        if systems != self.systems:
            self.systems = systems
            self.version += 1
        for channel in self._active.keys() & catalog.archived_events:
            self.set_active(channel, False)

    def receive(self, link: DeviceLink, frame: Frame, is_live: bool) -> None:
        """Starts and ends the events of a device. Frames from while it was offline count too, because something may have happened."""
        for channel, definition in frame.channels.items():
            if definition.event:
                self._definitions[channel] = definition.event
            elif self._definitions.pop(channel, None):  # the code of the device changed
                self.set_active(channel, False)
        if frame.channels:
            self.update_systems()
        # A device sends frames again that were not confirmed, and those must not start an event twice.
        session, seq = self._handled.get(link.device_id, ("", -1))
        if not is_live and session == link.session and frame.seq <= seq:
            return
        self._handled[link.device_id] = (link.session, frame.seq)
        at = utcnow() if is_live else sample_time(frame.time)
        for channel in frame.values.keys() & self._definitions.keys() - catalog.archived_events:
            value = frame.values[channel]
            if value is not None:  # without a valid reading nobody knows, so it stays as it is
                event = self._definitions[channel]
                self.set_active(channel, value is True, event.level, event.text, event.system, at)

    def add(self, level: Level, text: str) -> None:
        """Records something that happened just now."""
        now = utcnow()
        self._add(Event(system=PRAXIS, level=level, text=text, started_at=now, ended_at=now))

    def set_active(
        self, key: str, is_active: bool, level: Level = Level.WARNING, text: str = "", system: str = PRAXIS, at: datetime | None = None
    ) -> None:
        """Starts or ends the event with this key. Nothing happens when it already is that way, so call it as often as needed."""
        event = self._active.get(key)
        if is_active and event is None:
            event = self._active[key] = Event(system=system, level=level, key=key, text=text, started_at=at or utcnow())
            self._add(event)
        elif not is_active and event is not None:
            del self._active[key]
            event.ended_at = max(event.started_at, at or utcnow())  # the clock of the device can be behind
            journal.write(update(Event).where(col(Event.id) == event.id).values(ended_at=event.ended_at))
            self.version += 1

    def _add(self, event: Event) -> None:
        self._recent.append(event)
        if len(self._recent) > MAX_RECENT:
            oldest = next((old for old in self._recent if old.ended_at), None)
            if oldest:
                self._recent.remove(oldest)
        journal.write(insert(Event).values(event.model_dump()))
        self.version += 1

    def messages(self) -> list[dict[str, object]]:
        """What viewers get, from old to new. Times are in Unix milliseconds."""
        return [
            {
                "id": str(event.id),
                "system": event.system,
                "level": event.level,
                "text": event.text,
                "start": _milliseconds(event.started_at),
                "end": event.ended_at and _milliseconds(event.ended_at),
            }
            for event in self._recent
        ]


def _milliseconds(time: datetime) -> int:
    return round(time.timestamp() * 1000)


events = EventLog()
