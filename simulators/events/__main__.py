"""Cycle through events of two devices, to test the event bar without hardware."""

import logging
import time

from device import Device

from . import config


def values_at(device: int, seconds: float) -> dict[str, bool]:
    return {event.channel: event.is_active(seconds) for event in config.EVENTS if event.device == device}


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    devices = {id: Device(id, url=config.INGEST_URL) for id in (config.ENGINE, config.STAND)}
    for event in config.EVENTS:
        devices[event.device].create_event(event.channel, system=event.system, level=event.level, text=event.text)
    start = time.monotonic()
    while True:
        for id, device in devices.items():
            device.push(values_at(id, time.monotonic() - start))
        time.sleep(config.SAMPLE_INTERVAL_SECONDS)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
