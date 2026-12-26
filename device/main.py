"""A simulated device. A real one looks the same, but reads its values from sensors."""

import logging
import math
import os
import time

from device import Device

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")

device = Device(
    int(
        os.getenv("DEVICE_ID", "1000000001")
    ),  # the ID that the API reserves for the simulator
    url=os.getenv("PRAXIS_INGEST_URL", "ws://127.0.0.1:8000/api/v1/ws/ingest"),
    # url=os.getenv("PRAXIS_INGEST_URL", "wss://api.atalase.tech/api/v1/ws/ingest"),
)
device.create_channel("sim_tank_p", unit="bar", type=float)
device.create_channel("sim_tank_t", unit="°K", type=float)
device.create_channel("sim_flow", unit="kg/s", type=float)
device.create_channel("sim_bus_v", unit="V", type=float)
device.create_channel("tank_fill_pct", unit="%", type=float)
device.create_channel("lamp_on_state", type=bool)

lamp = {
    "on": False
}  # stands in for the hardware: a real device would read the state back from a sensor
device.register_command("lamp_on_cmd", type=bool, handler=lambda on: lamp.update(on=on))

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
