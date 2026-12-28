"""Pressure-fed LOX and ethanol static fire stand, about 2 kN, for the "Static Fire Stand" schematic.

Every reading comes from one model, so levels, pressures, flow and thrust always agree with the valves.
It is a demo and not an engine prediction. The plumbing follows the published stand of the Portland State Aerospace Society:
https://github.com/psas/liquid-engine-test-stand
"""

from __future__ import annotations

import logging
import math
import os
import random
import threading
import time
from dataclasses import dataclass, field
from functools import partial

from device import Device
from simulator import AMBIENT_PRESSURE_PA, SensorChannel, Valve
from simulator.fluid import BAR_TO_PA, PA_TO_BAR, UNIVERSAL_GAS_CONSTANT

DEVICE_ID = int(os.getenv("DEVICE_ID", "7811709066"))
INGEST_URL = os.getenv("PRAXIS_INGEST_URL", "ws://localhost:8000/api/v1/ws/ingest")
SAMPLE_INTERVAL_S = 0.1
SUBSTEP_S = 0.005

TANK_VOLUME_M3 = 0.015
FILL_FRACTION = 0.85
FILL_SECONDS = 45.0
REGULATOR_PA = 35.0 * BAR_TO_PA + AMBIENT_PRESSURE_PA
RELIEF_PA = 42.0 * BAR_TO_PA + AMBIENT_PRESSURE_PA
# The regulator passes less gas the closer the tank is to its set pressure, and never more than its orifice allows.
REGULATOR_MOL_S_PA = 2.8e-6
REGULATOR_MAX_MOL_S = 1.0
VENT_MOL_S_PA = 1.2e-6
PURGE_MOL_S = 0.4
PURGE_MANIFOLD_PA = 4.0 * BAR_TO_PA
DRAIN_KG_S = 0.35

BOTTLE_VOLUME_M3 = 0.05
BOTTLE_PA = 200.0 * BAR_TO_PA
BOTTLE_K = 291.0

THROAT_AREA_M2 = 6.9e-4
CHARACTERISTIC_VELOCITY_M_S = 1500.0
THRUST_COEFFICIENT = 1.36
CHAMBER_RESPONSE_S = 0.04
MANIFOLD_RESPONSE_S = 0.06

FLUIDS = ("lox", "fuel")
VALVES = ("press", "vent", "drain", "main", "purge")
CYCLE_S = 150.0
IGNITION_S = 75.0
CUTOFF_S = 91.0
# When the sequencer moves a valve. In between, commands from Praxis stay in effect.
SEQUENCE: tuple[tuple[float, str, str, bool], ...] = (
    (50.0, "both", "vent", False),
    (55.0, "both", "press", True),
    (70.0, "both", "purge", True),
    (74.0, "both", "purge", False),
    (IGNITION_S, "lox", "main", True),  # LOX leads, so that the engine never starts fuel rich
    (IGNITION_S + 0.3, "fuel", "main", True),
    (CUTOFF_S, "both", "main", False),
    (CUTOFF_S, "both", "purge", True),
    (CUTOFF_S + 1.0, "both", "press", False),
    (CUTOFF_S + 7.0, "both", "purge", False),
    (CUTOFF_S + 8.0, "both", "vent", True),
    (115.0, "both", "drain", True),
    (145.0, "both", "drain", False),
)


@dataclass
class Leg:
    """One propellant: its tank, its valves and its feed line up to the injector."""

    density_kg_m3: float
    ullage_k: float
    feed_area_m2: float
    injector_area_m2: float
    liquid_kg: float = 0.0
    gas_mol: float = 0.0
    flow_kg_s: float = 0.0
    injector_pa: float = AMBIENT_PRESSURE_PA
    valves: dict[str, Valve] = field(default_factory=lambda: {name: Valve(name, 0.01, stroke_time_s=0.15) for name in VALVES})

    def __post_init__(self) -> None:
        self.gas_mol = AMBIENT_PRESSURE_PA * self.ullage_m3 / self.gas_energy

    @property
    def gas_energy(self) -> float:
        return UNIVERSAL_GAS_CONSTANT * self.ullage_k

    @property
    def ullage_m3(self) -> float:
        return TANK_VOLUME_M3 - self.liquid_kg / self.density_kg_m3

    @property
    def level(self) -> float:
        return self.liquid_kg / self.density_kg_m3 / TANK_VOLUME_M3

    @property
    def pressure_pa(self) -> float:
        return self.gas_mol * self.gas_energy / self.ullage_m3

    def step(self, dt: float, chamber_pa: float, bottle_pa: float, is_filling: bool) -> float:
        """Advances the leg and returns how much nitrogen it took from the bottle, in mol."""
        opening = {}
        for name, valve in self.valves.items():
            valve.step(dt)
            opening[name] = valve.position

        supply_pa = min(REGULATOR_PA, bottle_pa)
        used = 0.0
        # The check valve lets gas into the tank, never back.
        droop = max(0.0, supply_pa - self.pressure_pa)
        pressurant = opening["press"] * min(REGULATOR_MAX_MOL_S, REGULATOR_MOL_S_PA * droop) * dt
        self.gas_mol += pressurant
        used += pressurant

        vent = opening["vent"] + (1.0 if self.pressure_pa > RELIEF_PA else 0.0)
        excess = max(0.0, self.pressure_pa - AMBIENT_PRESSURE_PA)
        self.gas_mol -= min(vent * VENT_MOL_S_PA * excess * dt, excess * self.ullage_m3 / self.gas_energy)
        if opening["vent"] > 0.0 and self.pressure_pa < AMBIENT_PRESSURE_PA:  # an open vent also breathes in
            self.gas_mol = AMBIENT_PRESSURE_PA * self.ullage_m3 / self.gas_energy

        if is_filling and self.level < FILL_FRACTION:
            self._move_liquid(FILL_FRACTION * TANK_VOLUME_M3 * self.density_kg_m3 / FILL_SECONDS * dt)

        # Feed line and injector are two orifices in series between the tank and the chamber.
        feed, injector = self.feed_area_m2 * opening["main"], self.injector_area_m2
        self.flow_kg_s = 0.0
        if feed > 0.0 and self.liquid_kg > 0.0:
            area = 1.0 / math.sqrt(1.0 / feed**2 + 1.0 / injector**2)
            self.flow_kg_s = area * math.sqrt(2.0 * self.density_kg_m3 * max(0.0, self.pressure_pa - chamber_pa))
        self._move_liquid(-(self.flow_kg_s + DRAIN_KG_S * opening["drain"]) * dt)

        purge = PURGE_MANIFOLD_PA * opening["purge"] * min(1.0, supply_pa / REGULATOR_PA)
        used += opening["purge"] * PURGE_MOL_S * dt
        target = chamber_pa + purge + self.flow_kg_s**2 / (2.0 * self.density_kg_m3 * injector**2)
        self.injector_pa += (target - self.injector_pa) * -math.expm1(-dt / MANIFOLD_RESPONSE_S)
        return used

    def _move_liquid(self, mass_kg: float) -> None:
        self.liquid_kg = max(0.0, self.liquid_kg + mass_kg)


class StaticFireStand:
    """Runs fill, pressurization, a 16 second burn, purge and drain, again and again."""

    def __init__(self, seed: int | None = None) -> None:
        self.legs = {
            "lox": Leg(density_kg_m3=1141.0, ullage_k=220.0, feed_area_m2=1.38e-5, injector_area_m2=1.63e-5),
            "fuel": Leg(density_kg_m3=789.0, ullage_k=288.0, feed_area_m2=1.26e-5, injector_area_m2=1.50e-5),
        }
        self._rng = random.Random(seed)
        self._noise: dict[str, SensorChannel] = {}
        self.chamber_pa = AMBIENT_PRESSURE_PA
        self.lox_c = -183.0
        self.restart()

    def restart(self) -> None:
        """Puts every valve in its safe position: vents open, everything else closed. Starts over with a full bottle."""
        self.clock = 0.0
        self.bottle_mol = BOTTLE_PA * BOTTLE_VOLUME_M3 / (UNIVERSAL_GAS_CONSTANT * BOTTLE_K)
        for leg in self.legs.values():
            for name, valve in leg.valves.items():
                valve.command(name == "vent")

    @property
    def bottle_pa(self) -> float:
        return self.bottle_mol * UNIVERSAL_GAS_CONSTANT * BOTTLE_K / BOTTLE_VOLUME_M3

    @property
    def thrust_n(self) -> float:
        return THRUST_COEFFICIENT * THROAT_AREA_M2 * max(0.0, self.chamber_pa - AMBIENT_PRESSURE_PA)

    def command(self, fluid: str, valve: str, opened: bool) -> None:
        self.legs[fluid].valves[valve].command(opened)

    def step(self, seconds: float) -> None:
        for _ in range(max(1, round(seconds / SUBSTEP_S))):
            self._step_once(SUBSTEP_S)

    def _step_once(self, dt: float) -> None:
        before, self.clock = self.clock, self.clock + dt
        for at, fluid, valve, opened in SEQUENCE:
            if before < at <= self.clock:
                for name in FLUIDS if fluid == "both" else (fluid,):
                    self.command(name, valve, opened)

        for leg in self.legs.values():
            self.bottle_mol -= leg.step(dt, self.chamber_pa, self.bottle_pa, is_filling=self.clock < 50.0)

        flows = [leg.flow_kg_s for leg in self.legs.values()]
        # It only burns with both propellants.
        burning_pa = sum(flows) * CHARACTERISTIC_VELOCITY_M_S / THROAT_AREA_M2 if min(flows) > 0.05 else 0.0
        target = max(AMBIENT_PRESSURE_PA, burning_pa)
        self.chamber_pa += (target - self.chamber_pa) * -math.expm1(-dt / CHAMBER_RESPONSE_S)

        # An open vent keeps LOX at its boiling point. In a closed tank it warms up slowly.
        is_boiling = self.legs["lox"].valves["vent"].is_open
        self.lox_c = max(-183.0, self.lox_c - 0.4 * dt) if is_boiling else self.lox_c + 0.02 * dt
        if self.clock >= CYCLE_S:
            self.restart()

    def _measure(self, key: str, value: float, noise: float, digits: int) -> float:
        channel = self._noise.setdefault(key, SensorChannel(noise, correlation_time_s=0.08))
        return round(channel.sample(value, SAMPLE_INTERVAL_S, self._rng), digits)

    def read(self) -> dict[str, float | bool]:
        """What the instruments show. Pressures are gauge pressures."""

        def bar(key: str, pressure_pa: float, noise: float) -> float:
            return self._measure(key, max(0.0, pressure_pa - AMBIENT_PRESSURE_PA) * PA_TO_BAR, noise, 2)

        used = 1.0 - self.bottle_pa / BOTTLE_PA
        # Combustion makes the chamber and the injectors noisier than the tanks.
        roughness = 0.12 + 0.03 * max(0.0, self.chamber_pa * PA_TO_BAR - 1.0)
        values: dict[str, float | bool] = {
            "stand_gn2_pressure": bar("stand_gn2_pressure", self.bottle_pa, 0.3),
            "stand_gn2_temperature": self._measure("stand_gn2_temperature", BOTTLE_K - 273.15 - 60.0 * used, 0.1, 1),
            "stand_chamber_pressure": self._pressure_with_roughness("stand_chamber_pressure", self.chamber_pa, roughness),
            "stand_thrust": self._measure("stand_thrust", self.thrust_n / 1000.0, 0.01 + 0.03 * self.thrust_n / 1000.0, 3),
        }
        for fluid, leg in self.legs.items():
            values |= {
                f"stand_{fluid}_pressure": bar(f"stand_{fluid}_pressure", leg.pressure_pa, 0.12),
                f"stand_{fluid}_level": self._measure(f"stand_{fluid}_level", leg.level * 100.0, 0.15, 1),
                f"stand_{fluid}_temperature": self._measure(
                    f"stand_{fluid}_temperature", self.lox_c if fluid == "lox" else 14.8, 0.1, 1
                ),
                f"stand_{fluid}_flow": self._measure(f"stand_{fluid}_flow", leg.flow_kg_s, 0.02 * leg.flow_kg_s + 0.001, 3),
                f"stand_{fluid}_injector_pressure": self._pressure_with_roughness(
                    f"stand_{fluid}_injector_pressure", leg.injector_pa, roughness
                ),
                **{f"stand_{fluid}_{name}_state": valve.is_open for name, valve in leg.valves.items()},
            }
        return values

    def _pressure_with_roughness(self, key: str, pressure_pa: float, roughness: float) -> float:
        channel = self._noise.setdefault(key, SensorChannel(roughness, correlation_time_s=0.05))
        channel.amplitude = roughness
        return round(channel.sample((pressure_pa - AMBIENT_PRESSURE_PA) * PA_TO_BAR, SAMPLE_INTERVAL_S, self._rng), 2)


def unit_of(channel: str) -> str:
    for ending, unit in (("pressure", "bar"), ("temperature", "°C"), ("level", "%"), ("flow", "kg/s"), ("thrust", "kN")):
        if channel.endswith(ending):
            return unit
    return ""


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    stand = StaticFireStand()
    lock = threading.Lock()

    def make_safe() -> None:
        with lock:
            stand.restart()

    def handle_command(fluid: str, valve: str, opened: bool) -> None:
        with lock:
            stand.command(fluid, valve, opened)

    device = Device(DEVICE_ID, url=INGEST_URL, on_connection_lost=make_safe)
    for name, value in stand.read().items():
        device.create_channel(name, unit=unit_of(name), type=type(value))
    for fluid in FLUIDS:
        for valve in VALVES:
            device.register_command(f"stand_{fluid}_{valve}_cmd", type=bool, handler=partial(handle_command, fluid, valve))

    previous = time.monotonic()
    while True:
        time.sleep(SAMPLE_INTERVAL_S)
        now = time.monotonic()
        with lock:
            stand.step(min(1.0, now - previous))
            readings = stand.read()
        previous = now
        device.push(readings)


if __name__ == "__main__":
    main()
