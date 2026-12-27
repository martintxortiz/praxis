"""Publish KEG telemetry and apply Praxis valve commands in simulation time."""

import logging
import math
import sys
import tempfile
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from functools import partial
from pathlib import Path

from device import Device

from . import config
from .sensors import Gauge, TankSensors
from .simulation import KegSimulation, Valve


@contextmanager
def claim_device(device_id: int) -> Iterator[None]:
    """Keep local KEG instances from interleaving samples for the same device."""
    path = Path(tempfile.gettempdir()) / f"praxis-keg-{device_id}.lock"
    # Closing the file releases the lock, even if the simulator exits abruptly.
    with path.open("a+b") as lock:
        try:
            if sys.platform == "win32":
                import msvcrt

                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except (BlockingIOError, PermissionError):
            raise SystemExit(f"KEG is already running for device {device_id}.") from None
        yield


class KegRunner:
    """Connects the simulation to Praxis: reads the sensors, and moves the valves on command."""

    def __init__(self, simulation: KegSimulation) -> None:
        self.simulation = simulation
        self.lox = TankSensors(simulation.lox)
        self.etoh = TankSensors(simulation.etoh)
        self._lock = threading.Lock()
        self._previous = time.monotonic()

    def _advance(self) -> None:
        """Bring the simulation and its sensors up to the current time. Hold the lock."""
        now = time.monotonic()
        seconds = now - self._previous
        self.simulation.advance(seconds)
        self.lox.advance(seconds)
        self.etoh.advance(seconds)
        self._previous = now

    def _set_valve(self, apply: Callable[[bool], None], opened: bool) -> None:
        # Command handlers run on device threads. Count the elapsed time under the old valve state.
        with self._lock:
            self._advance()
            apply(opened)

    def close_valves(self) -> None:
        """The safe state, for when the connection to Praxis is lost."""
        with self._lock:
            self._advance()
            self.simulation.close_valves()

    def run(self, device: Device) -> None:
        """Define the channels and commands, and send a frame at every sample interval."""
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
        device.create_channel("lox_manifold_pressure", unit="bar", type=float)
        device.create_channel("etoh_manifold_pressure", unit="bar", type=float)
        device.create_channel("n2_outlet_pressure", unit="bar", type=float)
        device.create_channel("purge_pressure", unit="bar", type=float)
        device.create_channel("chamber_pressure", unit="bar", type=float)
        device.create_channel("thrust", unit="N", type=float)
        outlet = Gauge(config.PRESSURE_NOISE_BAR)
        purge = Gauge(config.PRESSURE_NOISE_BAR)
        chamber = Gauge(config.PRESSURE_NOISE_BAR)
        thrust = Gauge(config.THRUST_NOISE_N)
        device.create_channel("n2_outlet_valve_state", type=bool)
        nitrogen = self.simulation.nitrogen
        device.register_command("n2_outlet_valve_cmd", type=bool, handler=partial(self._set_valve, nitrogen.set_outlet))
        # Every tank has all valves, except that only the oxygen tank has a vent.
        valves = {
            f"{fluid}_{valve}_valve": (tank, valve)
            for fluid, tank in (("lox", self.simulation.lox), ("etoh", self.simulation.etoh))
            for valve in Valve
            if valve != Valve.VENT or fluid == "lox"
        }
        for name, (tank, valve) in valves.items():
            device.create_channel(f"{name}_state", type=bool)
            handler = partial(self._set_valve, partial(tank.set_valve, valve=valve))
            device.register_command(f"{name}_cmd", type=bool, handler=handler)

        last_sample = self._previous
        while True:
            with self._lock:
                self._advance()
                elapsed = self._previous - last_sample
                last_sample = self._previous
                demo = self.simulation.engine_demo_active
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
                        "lox_manifold_pressure": self.lox.manifold_pressure_bar,
                        "etoh_manifold_pressure": self.etoh.manifold_pressure_bar,
                        "n2_outlet_pressure": outlet.read(nitrogen.pressure_bar, elapsed),
                        "purge_pressure": purge.read(nitrogen.pressure_bar, elapsed),
                        "chamber_pressure": chamber.read(config.DEMO_CHAMBER_BAR if demo else 0.0, elapsed),
                        "thrust": thrust.read(config.DEMO_THRUST_N if demo else 0.0, elapsed),
                        "n2_outlet_valve_state": nitrogen.opened,
                        **{f"{name}_state": tank.is_open(valve) for name, (tank, valve) in valves.items()},
                    }
                )
            time.sleep(config.SAMPLE_INTERVAL_SECONDS)


def main() -> None:
    if not math.isfinite(config.SAMPLE_INTERVAL_SECONDS) or config.SAMPLE_INTERVAL_SECONDS <= 0:
        raise ValueError("The sample interval must be positive and finite.")
    runner = KegRunner(KegSimulation())
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    with claim_device(config.DEVICE_ID):
        device = Device(config.DEVICE_ID, url=config.INGEST_URL, on_connection_lost=runner.close_valves)
        runner.run(device)


if __name__ == "__main__":
    main()
