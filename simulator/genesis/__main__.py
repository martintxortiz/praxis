import math
import time

from device import Device

device = Device(3431762775, url="ws://localhost:8000/api/v1/ws/ingest")

device.create_channel("genesis_tank_a_fill_pct", unit="%", type=float)


while True:
    device.push({"genesis_tank_a_fill_pct": 50 + 50 * math.sin(0.1 * time.monotonic())})
    time.sleep(0.1)
