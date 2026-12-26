from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, Field, StrictBool, StrictInt, StrictStr

from praxis_api.nodes.models import DataType

# Same rule as channel keys in the web client.
ChannelKey = Annotated[str, Field(pattern=r"^[A-Za-z0-9_]{1,128}$")]
DeviceId = Annotated[str, Field(pattern=r"^[1-9][0-9]{9}$")]
# None means "no valid reading". NaN is rejected because JSON cannot carry it, and NUL because PostgreSQL cannot store it.
Value = (
    StrictBool
    | Annotated[float, Field(strict=True, allow_inf_nan=False)]
    | Annotated[StrictStr, Field(max_length=1024, pattern=r"^[^\x00]*$")]
    | None
)


class ChannelDefinition(BaseModel):
    unit: str = Field(default="", max_length=32, pattern=r"^[^\x00]*$")
    type: DataType | None = None  # older devices do not send it


class Frame(BaseModel):
    """What a device measured at one moment."""

    seq: int = Field(ge=0)  # counts up by one per frame, and is sent back once the frame is stored
    time: int = Field(ge=0, lt=2**63)  # Unix time in nanoseconds, by the clock of the device
    values: dict[ChannelKey, Value]
    channels: dict[ChannelKey, ChannelDefinition] = {}  # what the device defined since its last frame


CommandValue = (
    StrictBool
    | StrictInt
    | Annotated[float, Field(strict=True, allow_inf_nan=False)]
    | Annotated[StrictStr, Field(max_length=1024, pattern=r"^[^\x00]*$")]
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
