from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, Field, StrictBool, StrictStr

# Same rule as channel keys in the web client.
ChannelKey = Annotated[str, Field(pattern=r"^[A-Za-z0-9_]{1,128}$")]
DeviceId = Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{1,64}$")]
# None means "no valid reading". NaN is rejected because JSON cannot carry it, and NUL because PostgreSQL cannot store it.
Value = (
    StrictBool
    | Annotated[float, Field(strict=True, allow_inf_nan=False)]
    | Annotated[StrictStr, Field(max_length=1024, pattern=r"^[^\x00]*$")]
    | None
)


class ChannelDefinition(BaseModel):
    unit: str = Field(default="", max_length=32, pattern=r"^[^\x00]*$")


class Frame(BaseModel):
    """What a device measured at one moment."""

    seq: int = Field(ge=0)  # counts up by one per frame, and is sent back once the frame is stored
    time: int = Field(ge=0, lt=2**63)  # Unix time in nanoseconds, by the clock of the device
    values: dict[ChannelKey, Value]
    channels: dict[ChannelKey, ChannelDefinition] = {}  # what the device defined since its last frame


class Sample(BaseModel):
    time: datetime
    value: float | str | None


class Channel(Sample):
    """A channel that has recorded data, with its last sample."""

    key: str
    device: str


# A hypertable: one partition per day, compressed once it is a day old.
# The primary key makes storing a frame twice harmless, so devices can resend after a lost connection.
CREATE_SAMPLE_TABLE = """
CREATE TABLE IF NOT EXISTS sample (
    time TIMESTAMPTZ NOT NULL,
    channel TEXT NOT NULL,
    value DOUBLE PRECISION,
    text TEXT,
    device TEXT NOT NULL,
    received TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (channel, time)
) WITH (
    tsdb.hypertable, tsdb.partition_column = 'time', tsdb.chunk_interval = '1 day', tsdb.create_default_indexes = false,
    tsdb.segmentby = 'channel', tsdb.orderby = 'time DESC'
)
"""
