"""Genesis hydrostatic water test device for Praxis.

Connects a pressurized water supply through a shared fill line to lox_tank and
fuel_tank. Relief valves are omitted intentionally so filling past working and
proof pressures triggers warning and critical alerts in Praxis.
"""

from __future__ import annotations

import logging
import os
import random
import threading
import time
from dataclasses import dataclass

from device import Device
from simulator import (
    WATER,
    Line,
    ManifoldNetwork,
    PressureSource,
    SensorChannel,
    Tank,
    TankBranch,
    Valve,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
logger = logging.getLogger(__name__)

DEVICE_ID = int(os.getenv("DEVICE_ID", "3431762775"))
INGEST_URL = os.getenv("PRAXIS_INGEST_URL", "ws://127.0.0.1:8000/api/v1/ws/ingest")
SAMPLE_INTERVAL_S = 0.05
EVENT_SYSTEM = "Genesis"

# Pressure alert thresholds with hysteresis to prevent chatter from sensor noise.
HIGH_PRESSURE_SET_BAR = 10.0
HIGH_PRESSURE_CLEAR_BAR = 9.5
OVERPRESSURE_SET_BAR = 15.0
OVERPRESSURE_CLEAR_BAR = 14.2


@dataclass
class HysteresisAlert:
    """Latches True above set_bar and clears below clear_bar."""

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
    """Two-tank hydrostatic water fill stand connected to Praxis."""

    def __init__(self, device_id: int = DEVICE_ID, url: str = INGEST_URL) -> None:
        self._lock = threading.Lock()
        self._rng = random.Random()

        # Pressurized water supply (20 bar abs) feeding a shared fill manifold.
        self.water_supply = PressureSource(
            name="water_supply", fluid=WATER, pressure_bar=20.0
        )
        self.main_fill_valve = Valve(
            name="main_fill_valve", orifice_diameter_m=0.008, stroke_time_s=0.3
        )
        self.main_fill_line = Line(
            name="main_fill_line",
            inner_diameter_m=0.014,
            length_m=4.0,
            minor_loss_k=1.5,
        )

        # LOX tank branch (30 L test tank filled with water for hydrostatic test).
        self.lox_tank = Tank(
            name="lox_tank",
            volume_m3=0.030,
            fluid=WATER,
            max_working_pressure_bar=HIGH_PRESSURE_SET_BAR,
            proof_pressure_bar=OVERPRESSURE_SET_BAR,
        )
        self.lox_fill_valve = Valve(
            name="lox_fill_valve", orifice_diameter_m=0.006, stroke_time_s=0.25
        )
        self.lox_fill_line = Line(
            name="lox_fill_line", inner_diameter_m=0.010, length_m=2.5, minor_loss_k=1.2
        )
        self.lox_vent_valve = Valve(
            name="lox_vent_valve", orifice_diameter_m=0.004, stroke_time_s=0.2
        )
        self.lox_drain_valve = Valve(
            name="lox_drain_valve", orifice_diameter_m=0.015, stroke_time_s=0.5
        )
        self.lox_branch = TankBranch(
            fill_valve=self.lox_fill_valve,
            fill_line=self.lox_fill_line,
            tank=self.lox_tank,
            vent_valve=self.lox_vent_valve,
            drain_valve=self.lox_drain_valve,
            has_check_valve=True,
        )

        # Fuel (ethanol) tank branch (25 L test tank filled with water for hydrostatic test).
        self.fuel_tank = Tank(
            name="fuel_tank",
            volume_m3=0.025,
            fluid=WATER,
            max_working_pressure_bar=HIGH_PRESSURE_SET_BAR,
            proof_pressure_bar=OVERPRESSURE_SET_BAR,
        )
        self.fuel_fill_valve = Valve(
            name="fuel_fill_valve", orifice_diameter_m=0.006, stroke_time_s=0.25
        )
        self.fuel_fill_line = Line(
            name="fuel_fill_line",
            inner_diameter_m=0.010,
            length_m=2.5,
            minor_loss_k=1.2,
        )
        self.fuel_vent_valve = Valve(
            name="fuel_vent_valve", orifice_diameter_m=0.004, stroke_time_s=0.2
        )
        self.fuel_drain_valve = Valve(
            name="fuel_drain_valve", orifice_diameter_m=0.015, stroke_time_s=0.5
        )
        self.fuel_branch = TankBranch(
            fill_valve=self.fuel_fill_valve,
            fill_line=self.fuel_fill_line,
            tank=self.fuel_tank,
            vent_valve=self.fuel_vent_valve,
            drain_valve=self.fuel_drain_valve,
            has_check_valve=True,
        )

        self.network = ManifoldNetwork(
            source=self.water_supply,
            main_valve=self.main_fill_valve,
            main_line=self.main_fill_line,
            branches=[self.lox_branch, self.fuel_branch],
        )

        self._alerts: dict[str, HysteresisAlert] = {
            "lox_high": HysteresisAlert(HIGH_PRESSURE_SET_BAR, HIGH_PRESSURE_CLEAR_BAR),
            "lox_over": HysteresisAlert(OVERPRESSURE_SET_BAR, OVERPRESSURE_CLEAR_BAR),
            "fuel_high": HysteresisAlert(
                HIGH_PRESSURE_SET_BAR, HIGH_PRESSURE_CLEAR_BAR
            ),
            "fuel_over": HysteresisAlert(OVERPRESSURE_SET_BAR, OVERPRESSURE_CLEAR_BAR),
        }

        self._sensors: dict[str, SensorChannel] = {
            "supply_p": SensorChannel(amplitude=0.03, min_value=0.0),
            "manifold_p": SensorChannel(amplitude=0.03, min_value=0.0),
            "main_flow": SensorChannel(amplitude=0.003, min_value=0.0),
            "lox_p": SensorChannel(amplitude=0.02, min_value=0.0),
            "lox_fill": SensorChannel(amplitude=0.04, min_value=0.0, max_value=100.0),
            "lox_temp": SensorChannel(amplitude=0.05),
            "lox_flow": SensorChannel(amplitude=0.002),
            "fuel_p": SensorChannel(amplitude=0.02, min_value=0.0),
            "fuel_fill": SensorChannel(amplitude=0.04, min_value=0.0, max_value=100.0),
            "fuel_temp": SensorChannel(amplitude=0.05),
            "fuel_flow": SensorChannel(amplitude=0.002),
        }

        self.device = Device(device_id, url=url, on_connection_lost=self._make_safe)
        self._register_channels_and_commands()

    def _register_channels_and_commands(self) -> None:
        """Define every channel, event and valve command of the stand."""
        # Shared fill line telemetry.
        self.device.create_channel(
            "genesis_fill_supply_pressure", unit="bar", type=float
        )
        self.device.create_channel(
            "genesis_fill_manifold_pressure", unit="bar", type=float
        )
        self.device.create_channel("genesis_fill_main_flow", unit="kg/s", type=float)
        self.device.create_channel("genesis_main_fill_valve_state", type=bool)

        # LOX tank telemetry.
        self.device.create_channel("genesis_lox_tank_pressure", unit="bar", type=float)
        self.device.create_channel("genesis_lox_tank_fill_pct", unit="%", type=float)
        self.device.create_channel("genesis_lox_tank_temp", unit="°C", type=float)
        self.device.create_channel("genesis_lox_fill_flow", unit="kg/s", type=float)
        self.device.create_channel("genesis_lox_fill_valve_state", type=bool)
        self.device.create_channel("genesis_lox_vent_valve_state", type=bool)
        self.device.create_channel("genesis_lox_drain_valve_state", type=bool)

        # Fuel tank telemetry.
        self.device.create_channel("genesis_fuel_tank_pressure", unit="bar", type=float)
        self.device.create_channel("genesis_fuel_tank_fill_pct", unit="%", type=float)
        self.device.create_channel("genesis_fuel_tank_temp", unit="°C", type=float)
        self.device.create_channel("genesis_fuel_fill_flow", unit="kg/s", type=float)
        self.device.create_channel("genesis_fuel_fill_valve_state", type=bool)
        self.device.create_channel("genesis_fuel_vent_valve_state", type=bool)
        self.device.create_channel("genesis_fuel_drain_valve_state", type=bool)

        # Overpressure events (no relief valves installed in this test).
        self.device.create_event(
            "genesis_lox_tank_high_pressure",
            system=EVENT_SYSTEM,
            level="warning",
            text=f"LOX tank pressure exceeded {HIGH_PRESSURE_SET_BAR:.1f} bar",
        )
        self.device.create_event(
            "genesis_lox_tank_overpressure",
            system=EVENT_SYSTEM,
            level="critical",
            text=f"LOX tank pressure exceeded proof limit ({OVERPRESSURE_SET_BAR:.1f} bar)",
        )
        self.device.create_event(
            "genesis_fuel_tank_high_pressure",
            system=EVENT_SYSTEM,
            level="warning",
            text=f"Fuel tank pressure exceeded {HIGH_PRESSURE_SET_BAR:.1f} bar",
        )
        self.device.create_event(
            "genesis_fuel_tank_overpressure",
            system=EVENT_SYSTEM,
            level="critical",
            text=f"Fuel tank pressure exceeded proof limit ({OVERPRESSURE_SET_BAR:.1f} bar)",
        )

        # Valve commands paired with matching _state channels.
        self.device.register_command(
            "genesis_main_fill_valve_cmd",
            type=bool,
            handler=lambda opened: self._set_valve(self.main_fill_valve, opened),
        )
        self.device.register_command(
            "genesis_lox_fill_valve_cmd",
            type=bool,
            handler=lambda opened: self._set_valve(self.lox_fill_valve, opened),
        )
        self.device.register_command(
            "genesis_lox_vent_valve_cmd",
            type=bool,
            handler=lambda opened: self._set_valve(self.lox_vent_valve, opened),
        )
        self.device.register_command(
            "genesis_lox_drain_valve_cmd",
            type=bool,
            handler=lambda opened: self._set_valve(self.lox_drain_valve, opened),
        )
        self.device.register_command(
            "genesis_fuel_fill_valve_cmd",
            type=bool,
            handler=lambda opened: self._set_valve(self.fuel_fill_valve, opened),
        )
        self.device.register_command(
            "genesis_fuel_vent_valve_cmd",
            type=bool,
            handler=lambda opened: self._set_valve(self.fuel_vent_valve, opened),
        )
        self.device.register_command(
            "genesis_fuel_drain_valve_cmd",
            type=bool,
            handler=lambda opened: self._set_valve(self.fuel_drain_valve, opened),
        )

    def _set_valve(self, valve: Valve, opened: bool) -> None:
        """Command a valve. Praxis calls this from a thread of the device library."""
        with self._lock:
            valve.command(opened)
        logger.info("Valve %s commanded %s", valve.name, "OPEN" if opened else "CLOSED")

    def _make_safe(self) -> None:
        """Close all fill and drain valves if the connection to Praxis drops."""
        with self._lock:
            self.main_fill_valve.command(False)
            self.lox_fill_valve.command(False)
            self.fuel_fill_valve.command(False)
            self.lox_drain_valve.command(False)
            self.fuel_drain_valve.command(False)
        logger.warning("Connection lost: closed all fill and drain valves")

    def step_and_snapshot(
        self, delta_seconds: float
    ) -> dict[str, float | bool | str | None]:
        """Advance physics and return a noisy telemetry frame."""
        with self._lock:
            self.network.step(delta_seconds)
            s = self._sensors
            rng = self._rng

            lox_p_bar = self.lox_tank.pressure_bar
            fuel_p_bar = self.fuel_tank.pressure_bar

            return {
                "genesis_fill_supply_pressure": s["supply_p"].sample(
                    self.water_supply.pressure_bar, delta_seconds, rng
                ),
                "genesis_fill_manifold_pressure": s["manifold_p"].sample(
                    self.network.manifold_pressure_bar, delta_seconds, rng
                ),
                "genesis_fill_main_flow": s["main_flow"].sample(
                    self.main_fill_line.mass_flow_kg_s, delta_seconds, rng
                ),
                "genesis_main_fill_valve_state": self.main_fill_valve.is_open,
                "genesis_lox_tank_pressure": s["lox_p"].sample(
                    lox_p_bar, delta_seconds, rng
                ),
                "genesis_lox_tank_fill_pct": s["lox_fill"].sample(
                    self.lox_tank.fill_pct, delta_seconds, rng
                ),
                "genesis_lox_tank_temp": s["lox_temp"].sample(
                    self.lox_tank.temperature_c, delta_seconds, rng
                ),
                "genesis_lox_fill_flow": s["lox_flow"].sample(
                    self.lox_fill_line.mass_flow_kg_s, delta_seconds, rng
                ),
                "genesis_lox_fill_valve_state": self.lox_fill_valve.is_open,
                "genesis_lox_vent_valve_state": self.lox_vent_valve.is_open,
                "genesis_lox_drain_valve_state": self.lox_drain_valve.is_open,
                "genesis_fuel_tank_pressure": s["fuel_p"].sample(
                    fuel_p_bar, delta_seconds, rng
                ),
                "genesis_fuel_tank_fill_pct": s["fuel_fill"].sample(
                    self.fuel_tank.fill_pct, delta_seconds, rng
                ),
                "genesis_fuel_tank_temp": s["fuel_temp"].sample(
                    self.fuel_tank.temperature_c, delta_seconds, rng
                ),
                "genesis_fuel_fill_flow": s["fuel_flow"].sample(
                    self.fuel_fill_line.mass_flow_kg_s, delta_seconds, rng
                ),
                "genesis_fuel_fill_valve_state": self.fuel_fill_valve.is_open,
                "genesis_fuel_vent_valve_state": self.fuel_vent_valve.is_open,
                "genesis_fuel_drain_valve_state": self.fuel_drain_valve.is_open,
                "genesis_lox_tank_high_pressure": self._alerts["lox_high"].update(
                    lox_p_bar
                ),
                "genesis_lox_tank_overpressure": self._alerts["lox_over"].update(
                    lox_p_bar
                ),
                "genesis_fuel_tank_high_pressure": self._alerts["fuel_high"].update(
                    fuel_p_bar
                ),
                "genesis_fuel_tank_overpressure": self._alerts["fuel_over"].update(
                    fuel_p_bar
                ),
            }

    def run(self) -> None:
        """Send a frame every SAMPLE_INTERVAL_S, until the program is stopped."""
        # The address is not logged, because it can contain a password.
        logger.info("Starting Genesis hydrostatic test device %s", DEVICE_ID)
        last_time = time.monotonic()
        while True:
            now = time.monotonic()
            # After a pause, such as a sleeping computer, the simulation continues instead of jumping ahead.
            delta_seconds = min(0.25, max(0.0, now - last_time))
            last_time = now
            frame = self.step_and_snapshot(delta_seconds)
            self.device.push(frame)
            time.sleep(SAMPLE_INTERVAL_S)


if __name__ == "__main__":
    genesis = GenesisHydrostaticTest()
    genesis.run()
