from __future__ import annotations

import logging
import os
import random
import signal
import sys
import threading
import time
from dataclasses import dataclass
from functools import partial

from praxis_device import Device
from simulator import WATER, Line, ManifoldNetwork, PressureSource, SensorChannel, Tank, TankBranch, Valve

logger = logging.getLogger(__name__)

DEVICE_ID = int(os.getenv("DEVICE_ID", "3431762775"))
INGEST_URL = os.getenv("PRAXIS_INGEST_URL", "ws://127.0.0.1:8000/api/v1/ws/ingest")
SAMPLE_INTERVAL_S = 0.05
EVENT_SYSTEM = "Genesis"

HIGH_PRESSURE_SET_BAR = 10.0
HIGH_PRESSURE_CLEAR_BAR = 9.5
OVERPRESSURE_SET_BAR = 15.0
OVERPRESSURE_CLEAR_BAR = 14.2

TANKS: tuple[tuple[str, str, float], ...] = (
    ("lox", "LOX", 0.030),
    ("fuel", "Fuel", 0.025),
)


@dataclass
class HysteresisAlert:
    set_bar: float
    clear_bar: float
    active: bool = False

    def update(self, pressure_bar: float) -> bool:
        if pressure_bar >= self.set_bar:
            self.active = True
        elif pressure_bar <= self.clear_bar:
            self.active = False
        return self.active


class GenesisHydrostaticTest:
    def __init__(self, device_id: int = DEVICE_ID, url: str = INGEST_URL) -> None:
        self._device_id = device_id
        self._lock = threading.Lock()
        self._rng = random.Random()

        self.water_supply = PressureSource(name="water_supply", fluid=WATER, pressure_bar=20.0)
        self.main_fill_valve = Valve(name="main_fill_valve", orifice_diameter_m=0.008, stroke_time_s=0.3)
        self.main_fill_line = Line(name="main_fill_line", inner_diameter_m=0.014, length_m=4.0, minor_loss_k=1.5)

        self._branches: dict[str, TankBranch] = {}
        self._alerts: dict[str, HysteresisAlert] = {}
        self._sensors: dict[str, SensorChannel] = {
            "supply_p": SensorChannel(amplitude=0.03, min_value=0.0),
            "manifold_p": SensorChannel(amplitude=0.03, min_value=0.0),
            "main_flow": SensorChannel(amplitude=0.003, min_value=0.0),
        }

        for key, _, volume_m3 in TANKS:
            branch = TankBranch(
                fill_valve=Valve(name=f"{key}_fill_valve", orifice_diameter_m=0.006, stroke_time_s=0.25),
                fill_line=Line(name=f"{key}_fill_line", inner_diameter_m=0.010, length_m=2.5, minor_loss_k=1.2),
                tank=Tank(name=f"{key}_tank", volume_m3=volume_m3, fluid=WATER),
                vent_valve=Valve(name=f"{key}_vent_valve", orifice_diameter_m=0.004, stroke_time_s=0.2),
                drain_valve=Valve(name=f"{key}_drain_valve", orifice_diameter_m=0.015, stroke_time_s=0.5),
                has_check_valve=True,
            )
            self._branches[key] = branch
            self._alerts[f"{key}_high"] = HysteresisAlert(HIGH_PRESSURE_SET_BAR, HIGH_PRESSURE_CLEAR_BAR)
            self._alerts[f"{key}_over"] = HysteresisAlert(OVERPRESSURE_SET_BAR, OVERPRESSURE_CLEAR_BAR)
            self._sensors[f"{key}_p"] = SensorChannel(amplitude=0.02, min_value=0.0)
            self._sensors[f"{key}_fill"] = SensorChannel(amplitude=0.04, min_value=0.0, max_value=100.0)
            self._sensors[f"{key}_temp"] = SensorChannel(amplitude=0.05)
            self._sensors[f"{key}_flow"] = SensorChannel(amplitude=0.002)

        self.network = ManifoldNetwork(
            source=self.water_supply,
            main_valve=self.main_fill_valve,
            main_line=self.main_fill_line,
            branches=list(self._branches.values()),
        )

        self.device = Device(device_id, url=url, on_connection_lost=self._make_safe)
        self._create_channels_and_commands()

    def _create_channels_and_commands(self) -> None:
        self.device.create_channel("genesis_fill_supply_pressure", unit="bar", data_type=float)
        self.device.create_channel("genesis_fill_manifold_pressure", unit="bar", data_type=float)
        self.device.create_channel("genesis_fill_main_flow", unit="kg/s", data_type=float)
        self.device.create_channel("genesis_main_fill_valve_state", data_type=bool)

        for key, _, _ in TANKS:
            self.device.create_channel(f"genesis_{key}_tank_pressure", unit="bar", data_type=float)
            self.device.create_channel(f"genesis_{key}_tank_fill_pct", unit="%", data_type=float)
            self.device.create_channel(f"genesis_{key}_tank_temp", unit="°C", data_type=float)
            self.device.create_channel(f"genesis_{key}_fill_flow", unit="kg/s", data_type=float)
            for valve_name in ("fill", "vent", "drain"):
                self.device.create_channel(f"genesis_{key}_{valve_name}_valve_state", data_type=bool)

        for key, label, _ in TANKS:
            self.device.create_event(
                f"genesis_{key}_tank_high_pressure",
                system=EVENT_SYSTEM,
                level="warning",
                text=f"{label} tank pressure exceeded {HIGH_PRESSURE_SET_BAR:.1f} bar",
            )
            self.device.create_event(
                f"genesis_{key}_tank_overpressure",
                system=EVENT_SYSTEM,
                level="critical",
                text=f"{label} tank pressure exceeded proof limit ({OVERPRESSURE_SET_BAR:.1f} bar)",
            )

        self.device.create_command(
            "genesis_main_fill_valve_cmd",
            data_type=bool,
            handler=partial(self._set_valve, self.main_fill_valve),
        )
        for key, _, _ in TANKS:
            branch = self._branches[key]
            assert branch.vent_valve is not None and branch.drain_valve is not None
            for valve_name, valve in (
                ("fill", branch.fill_valve),
                ("vent", branch.vent_valve),
                ("drain", branch.drain_valve),
            ):
                self.device.create_command(
                    f"genesis_{key}_{valve_name}_valve_cmd",
                    data_type=bool,
                    handler=partial(self._set_valve, valve),
                )

    def _set_valve(self, valve: Valve, opened: bool) -> None:
        with self._lock:
            valve.command(opened)
        logger.info("Valve %s commanded %s", valve.name, "OPEN" if opened else "CLOSED")

    def _make_safe(self) -> None:
        with self._lock:
            self.main_fill_valve.command(False)
            for branch in self._branches.values():
                branch.fill_valve.command(False)
                if branch.drain_valve is not None:
                    branch.drain_valve.command(False)
        logger.warning("Connection lost: closed all fill and drain valves")

    def step_and_snapshot(self, delta_seconds: float) -> dict[str, float | bool]:
        with self._lock:
            self.network.step(delta_seconds)
            s = self._sensors
            rng = self._rng
            frame: dict[str, float | bool] = {
                "genesis_fill_supply_pressure": s["supply_p"].sample(self.water_supply.pressure_bar, delta_seconds, rng),
                "genesis_fill_manifold_pressure": s["manifold_p"].sample(self.network.manifold_pressure_bar, delta_seconds, rng),
                "genesis_fill_main_flow": s["main_flow"].sample(self.main_fill_line.mass_flow_kg_s, delta_seconds, rng),
                "genesis_main_fill_valve_state": self.main_fill_valve.is_open,
            }
            for key, _, _ in TANKS:
                branch = self._branches[key]
                assert branch.vent_valve is not None and branch.drain_valve is not None
                pressure_bar = branch.tank.pressure_bar
                frame.update(
                    {
                        f"genesis_{key}_tank_pressure": s[f"{key}_p"].sample(pressure_bar, delta_seconds, rng),
                        f"genesis_{key}_tank_fill_pct": s[f"{key}_fill"].sample(branch.tank.fill_pct, delta_seconds, rng),
                        f"genesis_{key}_tank_temp": s[f"{key}_temp"].sample(branch.tank.temperature_c, delta_seconds, rng),
                        f"genesis_{key}_fill_flow": s[f"{key}_flow"].sample(branch.fill_line.mass_flow_kg_s, delta_seconds, rng),
                        f"genesis_{key}_fill_valve_state": branch.fill_valve.is_open,
                        f"genesis_{key}_vent_valve_state": branch.vent_valve.is_open,
                        f"genesis_{key}_drain_valve_state": branch.drain_valve.is_open,
                        f"genesis_{key}_tank_high_pressure": self._alerts[f"{key}_high"].update(pressure_bar),
                        f"genesis_{key}_tank_overpressure": self._alerts[f"{key}_over"].update(pressure_bar),
                    }
                )
            return frame

    def run(self) -> None:
        logger.info("Starting Genesis hydrostatic test device %s", self._device_id)
        last_time = time.monotonic()
        with self.device:
            while True:
                now = time.monotonic()
                delta_seconds = min(0.25, max(0.0, now - last_time))
                last_time = now
                self.device.push(self.step_and_snapshot(delta_seconds))
                time.sleep(SAMPLE_INTERVAL_S)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    signal.signal(signal.SIGTERM, lambda *_: sys.exit())
    GenesisHydrostaticTest().run()
