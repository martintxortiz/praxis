"""KEG uses constant fluid properties and an unlimited supply for each tank."""

import math
from dataclasses import dataclass, field

from . import config


@dataclass(frozen=True)
class Fluid:
    temperature_c: float
    density_kg_per_liter: float

    def __post_init__(self) -> None:
        if not math.isfinite(self.temperature_c) or self.temperature_c < -273.15:
            raise ValueError("Fluid temperature must be finite and at or above absolute zero.")
        if not math.isfinite(self.density_kg_per_liter) or self.density_kg_per_liter <= 0:
            raise ValueError("Fluid density must be positive and finite.")


LOX = Fluid(temperature_c=config.LOX_TEMPERATURE_C, density_kg_per_liter=config.LOX_DENSITY_KG_PER_LITER)
ETOH = Fluid(temperature_c=config.ETOH_TEMPERATURE_C, density_kg_per_liter=config.ETOH_DENSITY_KG_PER_LITER)


@dataclass
class Tank:
    fluid: Fluid
    capacity_liters: float
    target_liters: float
    flow_kg_s: float
    open_pressure_bar: float
    pressure_bar_abs: float
    valve_open: bool = field(default=False, init=False)
    _mass_kg: float = field(default=0.0, init=False)

    def __post_init__(self) -> None:
        if not math.isfinite(self.capacity_kg) or self.capacity_kg <= 0:
            raise ValueError("Tank capacity must be positive and finite.")
        if not 0 <= self.target_liters <= self.capacity_liters:
            raise ValueError("The fill target must be within the tank capacity.")
        if not math.isfinite(self.flow_kg_s) or self.flow_kg_s < 0:
            raise ValueError("Supply flow must be nonnegative and finite.")
        if not math.isfinite(self.open_pressure_bar) or self.open_pressure_bar < 0:
            raise ValueError("Supply pressure must be nonnegative and finite.")
        if not math.isfinite(self.pressure_bar_abs) or self.pressure_bar_abs <= 0:
            raise ValueError("Absolute tank pressure must be positive and finite.")

    @property
    def capacity_kg(self) -> float:
        return self.capacity_liters * self.fluid.density_kg_per_liter

    @property
    def target_kg(self) -> float:
        return self.target_liters * self.fluid.density_kg_per_liter

    def set_valve(self, opened: bool) -> None:
        if opened and self._mass_kg >= self.target_kg:
            raise ValueError("The tank has reached its fill target.")
        self.valve_open = opened

    @property
    def supply_pressure_bar(self) -> float:
        return self.open_pressure_bar if self.valve_open else 0.0

    @property
    def supply_rate_kg_s(self) -> float:
        return self.flow_kg_s if self.valve_open else 0.0

    @property
    def fill_pct(self) -> float:
        return self._mass_kg / self.capacity_kg * 100.0

    def fill(self, seconds: float) -> None:
        if not math.isfinite(seconds) or seconds < 0:
            raise ValueError("Elapsed time must be nonnegative and finite.")
        mass = self._mass_kg + self.supply_rate_kg_s * seconds
        # Repeated small time steps can leave the mass just below the cutoff.
        target = self.target_kg
        if mass >= target or math.isclose(mass, target, rel_tol=1e-12):
            self._mass_kg = target
            self.valve_open = False
        else:
            self._mass_kg = mass


class KegSimulation:
    def __init__(
        self,
        *,
        lox_flow_kg_s: float = config.LOX_FLOW_KG_S,
        etoh_flow_kg_s: float = config.ETOH_FLOW_KG_S,
        lox_pressure_bar: float = config.LOX_PRESSURE_BAR,
        etoh_pressure_bar: float = config.ETOH_PRESSURE_BAR,
    ) -> None:
        self.lox = Tank(
            LOX,
            capacity_liters=config.CAPACITY_LITERS,
            target_liters=config.TARGET_LITERS,
            flow_kg_s=lox_flow_kg_s,
            open_pressure_bar=lox_pressure_bar,
            pressure_bar_abs=config.LOX_TANK_PRESSURE_BAR_ABS,
        )
        self.etoh = Tank(
            ETOH,
            capacity_liters=config.CAPACITY_LITERS,
            target_liters=config.TARGET_LITERS,
            flow_kg_s=etoh_flow_kg_s,
            open_pressure_bar=etoh_pressure_bar,
            pressure_bar_abs=config.ETOH_TANK_PRESSURE_BAR_ABS,
        )

    def advance(self, seconds: float) -> None:
        self.lox.fill(seconds)
        self.etoh.fill(seconds)
