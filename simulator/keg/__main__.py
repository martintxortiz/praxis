import logging
import math
import signal
import sys
import tempfile
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from functools import partial
from pathlib import Path

from praxis_device import Device

from . import config
from .sensors import Gauge, TankSensors
from .simulation import KegSimulation, Valve


FLOAT_CHANNELS: tuple[tuple[str, str], ...] = (
    ("tank_lox_fill_pct", "%"),
    ("tank_etoh_fill_pct", "%"),
    ("tank_lox_pressure", "bar(a)"),
    ("tank_etoh_pressure", "bar(a)"),
    ("tank_lox_temperature", "°C"),
    ("tank_etoh_temperature", "°C"),
    ("lox_supply_rate", "g/s"),
    ("etoh_supply_rate", "g/s"),
    ("lox_supply_pressure", "bar"),
    ("etoh_supply_pressure", "bar"),
    ("lox_manifold_pressure", "bar"),
    ("etoh_manifold_pressure", "bar"),
    ("n2_outlet_pressure", "bar"),
    ("purge_pressure", "bar"),
    ("chamber_pressure", "bar"),
    ("thrust", "N"),
)


@contextmanager
def claim_device(device_id: int) -> Iterator[None]:
    path = Path(tempfile.gettempdir()) / f"praxis-keg-{device_id}.lock"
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
    def __init__(self, simulation: KegSimulation) -> None:
        self.simulation = simulation
        self.lox = TankSensors(simulation.lox)
        self.etoh = TankSensors(simulation.etoh)
        self._lock = threading.Lock()
        self._previous = time.monotonic()

    def _advance(self) -> None:
        now = time.monotonic()
        seconds = min(60.0, max(0.0, now - self._previous))
        self.simulation.advance(seconds)
        self.lox.advance(seconds)
        self.etoh.advance(seconds)
        self._previous = now

    def _set_valve(self, apply: Callable[[bool], None], opened: bool) -> None:
        with self._lock:
            self._advance()
            apply(opened)

    def close_valves(self) -> None:
        with self._lock:
            self._advance()
            self.simulation.close_valves()

    def run(self, device: Device) -> None:
        for name, unit in FLOAT_CHANNELS:
            device.create_channel(name, unit=unit, data_type=float)
        outlet = Gauge(config.PRESSURE_NOISE_BAR)
        purge = Gauge(config.PRESSURE_NOISE_BAR)
        chamber = Gauge(config.PRESSURE_NOISE_BAR)
        thrust = Gauge(config.THRUST_NOISE_N)
        nitrogen = self.simulation.nitrogen
        valves: list[tuple[str, Callable[[bool], None], Callable[[], bool]]] = [
            ("n2_outlet_valve", nitrogen.set_outlet, lambda: nitrogen.opened),
            *[
                (
                    f"{fluid}_{valve}_valve",
                    partial(tank.set_valve, valve=valve),
                    partial(tank.is_open, valve),
                )
                for fluid, tank in (("lox", self.simulation.lox), ("etoh", self.simulation.etoh))
                for valve in Valve
                if valve != Valve.VENT or fluid == "lox"
            ],
        ]
        for name, apply, _ in valves:
            device.create_channel(f"{name}_state", data_type=bool)
            device.create_command(f"{name}_cmd", data_type=bool, handler=partial(self._set_valve, apply))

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
                        **{f"{name}_state": is_open() for name, _, is_open in valves},
                    }
                )
            time.sleep(config.SAMPLE_INTERVAL_SECONDS)


def main() -> None:
    if not math.isfinite(config.SAMPLE_INTERVAL_SECONDS) or config.SAMPLE_INTERVAL_SECONDS <= 0:
        raise ValueError("The sample interval must be positive and finite.")
    runner = KegRunner(KegSimulation())
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    signal.signal(signal.SIGTERM, lambda *_: sys.exit())
    with (
        claim_device(config.DEVICE_ID),
        Device(config.DEVICE_ID, url=config.INGEST_URL, on_connection_lost=runner.close_valves) as device,
    ):
        runner.run(device)


if __name__ == "__main__":
    main()
