"""Notices frames that never arrived, such as those a device had to forget because the API was gone for too long."""

from datetime import datetime

from sqlalchemy import BigInteger, DateTime
from sqlmodel import Field, Session, SQLModel

from praxis_api.db.base import utcnow
from praxis_api.telemetry.hub import DeviceLink
from praxis_api.telemetry.models import Frame, sample_time


class DeviceSession(SQLModel, table=True):
    """The last frame that was stored of each run of a device. Kept in the database, to compare with it after a restart of the API."""

    __tablename__ = "device_session"

    device: str = Field(primary_key=True)
    session: str = Field(primary_key=True)
    seq: int = Field(sa_type=BigInteger)
    time: datetime = Field(sa_type=DateTime(timezone=True))


class TelemetryGap(SQLModel, table=True):
    """Frames that a device sent or measured, and that are not in the database."""

    __tablename__ = "telemetry_gap"

    device: str = Field(primary_key=True)
    session: str = Field(primary_key=True)
    first_seq: int = Field(primary_key=True, sa_type=BigInteger)  # the first frame that is missing
    frames: int = Field(sa_type=BigInteger)  # how many are missing
    # The frames on both sides of the gap, by the clock of the device. Without `after`, the first frames of the run are missing.
    after: datetime | None = Field(default=None, sa_type=DateTime(timezone=True))
    before: datetime = Field(sa_type=DateTime(timezone=True))
    found_at: datetime = Field(default_factory=utcnow, sa_type=DateTime(timezone=True), index=True)


def find_gaps(session: Session, frames: list[tuple[DeviceLink, Frame]]) -> list[TelemetryGap]:
    """Compares the frames with the last ones that were stored, and adds what is missing to the database session.

    Frames that are sent again have a lower `seq`, which is not a gap.
    """
    last: dict[tuple[str, str], tuple[int, datetime | None]] = {}
    gaps: list[TelemetryGap] = []
    for link, frame in frames:
        if not link.session:
            continue
        key = (link.device_id, link.session)
        if key not in last:
            known = session.get(DeviceSession, key)
            last[key] = (known.seq, known.time) if known else (-1, None)
        seq, time = last[key]
        if frame.seq <= seq:
            continue
        measured_at = sample_time(frame.time)
        if frame.seq > seq + 1:
            gaps.append(
                TelemetryGap(
                    device=key[0], session=key[1], first_seq=seq + 1, frames=frame.seq - seq - 1, after=time, before=measured_at
                )
            )
        last[key] = (frame.seq, measured_at)
    for (device, run), (seq, time) in last.items():
        if time is not None:
            session.merge(DeviceSession(device=device, session=run, seq=seq, time=time))
    session.add_all(gaps)
    return gaps
