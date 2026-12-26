from datetime import datetime, timedelta, timezone
from enum import StrEnum
from typing import Annotated, Self

from pydantic import BaseModel, Field, StrictBool, StrictInt, StrictStr, model_validator

from praxis_api.nodes.models import DataType

# The web client and the device use these too. Run scripts/write_rules.py after changing one.
CHANNEL_KEY = r"^[A-Za-z0-9_]{1,128}$"
DEVICE_ID = r"^[1-9][0-9]{9}$"
MAX_TEXT_LENGTH = 1024
MAX_UNIT_LENGTH = 32
MAX_SYSTEM_LENGTH = 32
MAX_EVENT_TEXT_LENGTH = 200
MAX_FRAME_CHARS = 1_000_000

ChannelKey = Annotated[str, Field(pattern=CHANNEL_KEY)]
DeviceId = Annotated[str, Field(pattern=DEVICE_ID)]
# None means "no valid reading". NaN is rejected because JSON cannot carry it, and NUL because PostgreSQL cannot store it.
Value = (
    StrictBool
    | Annotated[float, Field(strict=True, allow_inf_nan=False)]
    | Annotated[StrictStr, Field(max_length=MAX_TEXT_LENGTH, pattern=r"^[^\x00]*$")]
    | None
)


class Level(StrEnum):
    """How bad an event is, from the least to the most. Everything above `info` is an alert."""

    INFO = "info"
    WARNING = "warning"
    CRITICAL = "critical"


class EventDefinition(BaseModel):
    """Makes a bool channel an event, which lasts for as long as the channel is true. Stored as `event` in the content of the channel."""

    system: str = Field(min_length=1, max_length=MAX_SYSTEM_LENGTH, pattern=r"^[^\x00]*$")  # its tab. Several devices can share one.
    level: Level
    text: str = Field(min_length=1, max_length=MAX_EVENT_TEXT_LENGTH, pattern=r"^[^\x00]*$")


class ChannelDefinition(BaseModel):
    unit: str = Field(default="", max_length=MAX_UNIT_LENGTH, pattern=r"^[^\x00]*$")
    type: DataType | None = None  # older devices do not send it
    event: EventDefinition | None = None

    @model_validator(mode="after")
    def only_bool_channels_are_events(self) -> Self:
        if self.event and self.type is not DataType.BOOL:
            raise ValueError("only a bool channel can be an event")
        return self


class Frame(BaseModel):
    """What a device measured at one moment."""

    seq: int = Field(ge=0)  # counts up by one per frame, and is sent back once the frame is stored
    time: int = Field(ge=0, lt=2**63)  # Unix time in nanoseconds, by the clock of the device
    values: dict[ChannelKey, Value]
    channels: dict[ChannelKey, ChannelDefinition] = {}  # what the device defined since its last frame


EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)


def sample_time(nanoseconds: int) -> datetime:
    """The time of a frame as it is stored, which is in whole microseconds."""
    return EPOCH + timedelta(microseconds=nanoseconds // 1000)


CommandValue = (
    StrictBool
    | StrictInt
    | Annotated[float, Field(strict=True, allow_inf_nan=False)]
    | Annotated[StrictStr, Field(max_length=MAX_TEXT_LENGTH, pattern=r"^[^\x00]*$")]
)


class CommandDefinition(BaseModel):
    type: DataType


class Announcement(BaseModel):
    """Every command a device has. Sent when it connects, and again when it gets another one."""

    commands: dict[ChannelKey, CommandDefinition]


class CommandResult(BaseModel):
    id: str
    ok: bool
    error: str | None = Field(default=None, max_length=1024)


class ResultMessage(BaseModel):
    result: CommandResult


class Sample(BaseModel):
    time: datetime
    value: float | str | None


class Channel(Sample):
    """A channel that has recorded data, with its last sample."""

    key: str
    device: str
