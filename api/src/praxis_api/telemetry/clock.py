import logging
import time

from sqlalchemy import insert

from praxis_api.db.base import utcnow
from praxis_api.telemetry.catalog import catalog
from praxis_api.telemetry.events import events
from praxis_api.telemetry.journal import ClockOffset, journal
from praxis_api.telemetry.models import Level

logger = logging.getLogger("uvicorn.error")

WINDOW_SECONDS = 5
CHANGE_MS = 100  # smaller changes may come from the network
WARN_MS = 1000


class ClockWatch:
    """Measures how far the clock of a device is ahead of ours, during one connection.

    A frame arrives some time after it was measured, and never before. So of all frames in a window, the one that looks
    furthest ahead was delayed the least, and is the closest to the real offset.
    """

    def __init__(self, device_id: str) -> None:
        self._device_id = device_id
        self._furthest_ahead: int | None = None  # nanoseconds
        self._window_end = time.monotonic() + WINDOW_SECONDS
        self._recorded: float | None = None

    def add(self, measured_at: int) -> None:
        """Takes the time of a frame that was sent right after it was measured."""
        ahead = measured_at - time.time_ns()
        self._furthest_ahead = ahead if self._furthest_ahead is None else max(self._furthest_ahead, ahead)
        if time.monotonic() >= self._window_end:
            self._record()
            self._window_end = time.monotonic() + WINDOW_SECONDS

    def stop(self) -> None:
        """Makes sure that short connections have a measurement too."""
        if self._recorded is None:
            self._record()

    def _record(self) -> None:
        if self._furthest_ahead is None:
            return
        offset = self._furthest_ahead / 1_000_000
        self._furthest_ahead = None
        if self._recorded is not None and abs(offset - self._recorded) < CHANGE_MS:
            return
        self._recorded = offset
        journal.write(insert(ClockOffset).values(device=self._device_id, measured_at=utcnow(), offset_ms=offset))
        is_wrong = abs(offset) >= WARN_MS
        text = f"The clock of {catalog.device_name(self._device_id)} is off by more than {WARN_MS / 1000:g} second"
        events.set_active(f"clock:{self._device_id}", is_wrong, Level.WARNING, text)
        if is_wrong:
            logger.warning("The clock of device %s is off by %.1f seconds", self._device_id, offset / 1000)
