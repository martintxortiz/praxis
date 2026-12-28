import logging
import math
import os
import signal
import sys
import time

from praxis_device import Device

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
signal.signal(signal.SIGTERM, lambda *_: sys.exit())

lamp = {"on": False}

with Device(
    int(os.getenv("DEVICE_ID", "1000000001")),
    url=os.getenv("PRAXIS_INGEST_URL", "ws://127.0.0.1:8000/api/v1/ws/ingest"),
) as device:
    device.create_channel("sim_tank_p", unit="bar", data_type=float)
    device.create_channel("sim_tank_t", unit="K", data_type=float)
    device.create_channel("sim_flow", unit="kg/s", data_type=float)
    device.create_channel("sim_bus_v", unit="V", data_type=float)
    device.create_channel("tank_fill_pct", unit="%", data_type=float)
    device.create_channel("lamp_on_state", data_type=bool)
    device.create_command("lamp_on_cmd", data_type=bool, handler=lambda on: lamp.update(on=on))

    while True:
        t = time.monotonic()
        device.push(
            {
                "sim_tank_p": 50 + 10 * math.sin(0.5 * t),
                "sim_tank_t": 90 + 2 * math.sin(0.2 * t),
                "sim_flow": 12 + 3 * math.sin(0.8 * t),
                "sim_bus_v": 28 + 0.3 * math.sin(2 * t),
                "tank_fill_pct": 50 + 50 * math.sin(0.1 * t),
                "lamp_on_state": lamp["on"],
            }
        )
        time.sleep(0.05)
