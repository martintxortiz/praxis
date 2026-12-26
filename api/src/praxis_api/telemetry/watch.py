"""Raises the alerts of Praxis itself."""

import asyncio
import logging

from sqlmodel import Session, select

from praxis_api.telemetry.catalog import catalog
from praxis_api.telemetry.events import events
from praxis_api.telemetry.gaps import DeviceSession
from praxis_api.telemetry.hub import hub
from praxis_api.telemetry.models import Level
from praxis_api.telemetry.recorder import recorder

logger = logging.getLogger("uvicorn.error")

INTERVAL_SECONDS = 1
START_SECONDS = 5  # devices need a moment to connect again after the API started


def load_known_devices(session: Session) -> None:
    """Every device that was ever connected is expected to be, also when the API restarts. Archive a device to change that."""
    for device in session.exec(select(DeviceSession.device).distinct()):
        hub.connections.setdefault(device, 0)


async def watch() -> None:
    """Compares every second what is wrong with the active alerts. Looking at the state itself, and not at changes of it, means
    that no alert is missed or stays forever. A connection that is lost for less than a second can go unnoticed."""
    await asyncio.sleep(START_SECONDS)
    while True:
        try:
            _check()
        except Exception:  # without this, one mistake would silently stop every alert
            logger.exception("Could not check for alerts")
        await asyncio.sleep(INTERVAL_SECONDS)


def _check() -> None:
    events.set_active("storing", not recorder.is_storing, Level.CRITICAL, "The database is not storing telemetry")
    for id, connections in hub.connections.items():
        device = catalog.devices.get(id)
        is_archived = device is not None and device.is_archived  # taken out of service, so nobody misses it
        text = f"{catalog.device_name(id)} is not connected"
        events.set_active(f"connection:{id}", connections == 0 and not is_archived, Level.CRITICAL, text)
        if is_archived:
            events.set_active(f"clock:{id}", False)
    events.update_systems()  # a user may have archived a channel
