"""Publish KEG telemetry and apply Praxis valve commands in simulation time."""

import logging
import math
import threading
import time
from functools import partial

from device import Device

from . import config
from .sensors import TankSensors
from .simulation import KegSimulation, Tank


class KegRunner:
    def __init__(self, simulation: KegSimulation) -> None:
        self.simulation = simulation
        self.lox = TankSensors(simulation.lox)
        self.etoh = TankSensors(simulation.etoh)
        self._lock = threading.Lock()
        self._previous = time.monotonic()

    def _advance(self) -> None:
        now = time.monotonic()
        seconds = now - self._previous
        self.simulation.advance(seconds)
        self.lox.advance(seconds)
        self.etoh.advance(seconds)
        self._previous = now

    def _set_valve(self, tank: Tank, opened: bool) -> None:
        # Command handlers run on device threads. Count the elapsed time under the old valve state.
        with self._lock:
            self._advance()
            tank.set_valve(opened)

    def close_valves(self) -> None:
        with self._lock:
            self._advance()
            self.simulation.lox.set_valve(False)
            self.simulation.etoh.set_valve(False)

    def run(self, device: Device) -> None:
        device.create_channel("tank_lox_fill_pct", unit="%", type=float)
        device.create_channel("tank_etoh_fill_pct", unit="%", type=float)
        device.create_channel("tank_lox_pressure", unit="bar(a)", type=float)
        device.create_channel("tank_etoh_pressure", unit="bar(a)", type=float)
        device.create_channel("tank_lox_temperature", unit="°C", type=float)
        device.create_channel("tank_etoh_temperature", unit="°C", type=float)
        device.create_channel("lox_supply_rate", unit="g/s", type=float)
        device.create_channel("etoh_supply_rate", unit="g/s", type=float)
        device.create_channel("lox_supply_pressure", unit="bar", type=float)
        device.create_channel("etoh_supply_pressure", unit="bar", type=float)
        device.create_channel("lox_supply_valve_state", type=bool)
        device.create_channel("etoh_supply_valve_state", type=bool)
        device.register_command("lox_supply_valve_cmd", type=bool, handler=partial(self._set_valve, self.simulation.lox))
        device.register_command("etoh_supply_valve_cmd", type=bool, handler=partial(self._set_valve, self.simulation.etoh))

        while True:
            with self._lock:
                self._advance()
                device.push(
                    {
                        "tank_lox_fill_pct": self.lox.fill_pct,
                        "tank_etoh_fill_pct": self.etoh.fill_pct,
                        "tank_lox_pressure": self.lox.pressure_bar_abs,
                        "tank_etoh_pressure": self.etoh.pressure_bar_abs,
                        "tank_lox_temperature": self.lox.temperature_c,
                        "tank_etoh_temperature": self.etoh.temperature_c,
                        "lox_supply_rate": self.lox.supply_rate_g_s,
                        "etoh_supply_rate": self.etoh.supply_rate_g_s,
                        "lox_supply_pressure": self.lox.supply_pressure_bar,
                        "etoh_supply_pressure": self.etoh.supply_pressure_bar,
                        "lox_supply_valve_state": self.simulation.lox.valve_open,
                        "etoh_supply_valve_state": self.simulation.etoh.valve_open,
                    }
                )
            time.sleep(config.SAMPLE_INTERVAL_SECONDS)


def main() -> None:
    if not math.isfinite(config.SAMPLE_INTERVAL_SECONDS) or config.SAMPLE_INTERVAL_SECONDS <= 0:
        raise ValueError("The sample interval must be positive and finite.")
    runner = KegRunner(KegSimulation())
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    device = Device(config.DEVICE_ID, url=config.INGEST_URL, on_connection_lost=runner.close_valves)
    runner.run(device)


if __name__ == "__main__":
    main()
