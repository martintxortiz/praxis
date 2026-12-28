"""Send simulated telemetry for four fluid/propulsion/thermal test rigs to Praxis."""

from __future__ import annotations

import logging
import os
import threading
import time
from functools import partial

from device import Device

from .model import SIGNALS, SWITCHES, Showcase

DEVICE_ID = int(os.getenv("DEVICE_ID", "2295639744"))
INGEST_URL = os.getenv("PRAXIS_INGEST_URL", "ws://localhost:8000/api/v1/ws/ingest")
SAMPLE_INTERVAL_S = 0.5

EVENTS: dict[str, tuple[str, str, str]] = {
    "bp_nozzle_warn_event": ("Propulsion", "warning", "Nozzle throat temperature above 640 °C"),
}


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    showcase = Showcase()
    lock = threading.Lock()
    device = Device(DEVICE_ID, url=INGEST_URL)

    def handle_command(name: str, value: bool) -> None:
        with lock:
            showcase.set_switch(name, value)

    initial = showcase.read(0.0, SAMPLE_INTERVAL_S)
    for name, value in initial.items():
        if name in EVENTS:
            system, level, text = EVENTS[name]
            device.create_event(name, system=system, level=level, text=text)
        else:
            unit = SIGNALS[name]["unit"] if name in SIGNALS else ""
            device.create_channel(name, unit=unit, type=type(value))

    for name in SWITCHES:
        device.register_command(f"{name}_cmd", type=bool, handler=partial(handle_command, name))

    start = previous = time.monotonic()
    while True:
        now = time.monotonic()
        with lock:
            readings = showcase.read(now - start, now - previous)
        previous = now
        device.push(readings)
        time.sleep(SAMPLE_INTERVAL_S)


if __name__ == "__main__":
    main()
