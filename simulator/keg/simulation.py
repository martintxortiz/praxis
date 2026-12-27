"""KEG uses constant fluid properties and an unlimited supply for each tank."""

import math
from dataclasses import dataclass, field
from enum import StrEnum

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


class Valve(StrEnum):
    """The valves of a tank. The values are part of the channel names."""

    SUPPLY = "supply"
    PRESS = "press"
    MAIN = "main"
    PURGE = "purge"
    VENT = "vent"


@dataclass
class NitrogenSupply:
    """The outlet that feeds the press and purge valves of both tanks."""

    opened: bool = False

    @property
    def pressure_bar(self) -> float:
        return config.N2_GAUGE_BAR if self.opened else 0.0

    def set_outlet(self, opened: bool) -> None:
        self.opened = opened


@dataclass
class Tank:
    """One propellant tank with its valves. Tracks the liquid mass and the pressure above ambient."""

    fluid: Fluid
    capacity_liters: float
    target_liters: float
    flow_kg_s: float
    open_pressure_bar: float
    pressure_bar_abs: float
    nitrogen: NitrogenSupply = field(default_factory=NitrogenSupply)
    _open: set[Valve] = field(default_factory=set, init=False)
    _gauge_bar: float = field(default=0.0, init=False)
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

    def is_open(self, valve: Valve) -> bool:
        return valve in self._open

    @property
    def valve_open(self) -> bool:
        return self.is_open(Valve.SUPPLY)

    def set_valve(self, opened: bool, valve: Valve = Valve.SUPPLY) -> None:
        if opened and valve == Valve.SUPPLY and self._mass_kg >= self.target_kg:
            raise ValueError("The tank has reached its fill target.")
        if opened:
            self._open.add(valve)
        else:
            self._open.discard(valve)

    def close_valves(self) -> None:
        self._open.clear()

    @property
    def tank_pressure_bar_abs(self) -> float:
        return self.pressure_bar_abs + self._gauge_bar

    @property
    def manifold_pressure_bar(self) -> float:
        # A purge feeds the manifold directly, bypassing the tank.
        purge = self.nitrogen.pressure_bar if self.is_open(Valve.PURGE) else 0.0
        main = self._gauge_bar if self.is_open(Valve.MAIN) and self._mass_kg > 0 else 0.0
        return max(purge, main)

    @property
    def supply_pressure_bar(self) -> float:
        return self.open_pressure_bar if self.valve_open else 0.0

    @property
    def supply_rate_kg_s(self) -> float:
        if self.supply_pressure_bar <= self._gauge_bar:
            return 0.0
        return self.flow_kg_s * math.sqrt(1 - self._gauge_bar / self.supply_pressure_bar)

    @property
    def main_fraction(self) -> float:
        """Fraction of the demo flow available through the liquid path alone."""
        if not self.is_open(Valve.MAIN) or self._mass_kg <= 0 or config.N2_GAUGE_BAR == 0:
            return 0.0
        return math.sqrt(self._gauge_bar / config.N2_GAUGE_BAR)

    @property
    def main_rate_kg_s(self) -> float:
        return self.main_fraction * config.MAIN_DRAIN_LITERS_S * self.fluid.density_kg_per_liter

    @property
    def fill_pct(self) -> float:
        return self._mass_kg / self.capacity_kg * 100.0

    def advance(self, seconds: float) -> None:
        if not math.isfinite(seconds) or seconds < 0:
            raise ValueError("Elapsed time must be nonnegative and finite.")
        # A sealed tank holds pressure. Venting takes precedence over pressurization.
        main = self.is_open(Valve.MAIN)
        vent = self.is_open(Valve.VENT)
        press = self.is_open(Valve.PRESS) and self.nitrogen.pressure_bar > 0
        if press or vent or main:
            goal = self.nitrogen.pressure_bar if press and not vent else 0.0
            fraction = -math.expm1(-seconds / config.PRESSURE_RESPONSE_SECONDS)
            self._gauge_bar += (goal - self._gauge_bar) * fraction
        mass = max(0.0, self._mass_kg + (self.supply_rate_kg_s - self.main_rate_kg_s) * seconds)
        # Repeated small time steps can leave the mass just below the cutoff.
        target = self.target_kg
        if mass >= target or math.isclose(mass, target, rel_tol=1e-12):
            self._mass_kg = target
            self.set_valve(False)
        else:
            self._mass_kg = mass


class KegSimulation:
    """Both tanks, their nitrogen supply, and the chamber readings that follow from the main flows."""

    def __init__(
        self,
        *,
        lox_flow_kg_s: float = config.LOX_FLOW_KG_S,
        etoh_flow_kg_s: float = config.ETOH_FLOW_KG_S,
        lox_pressure_bar: float = config.LOX_PRESSURE_BAR,
        etoh_pressure_bar: float = config.ETOH_PRESSURE_BAR,
    ) -> None:
        times = (config.PRESSURE_RESPONSE_SECONDS, config.DEMO_RESPONSE_SECONDS)
        if any(not math.isfinite(t) or t <= 0 for t in times):
            raise ValueError("Response times must be positive and finite.")
        values = (config.N2_GAUGE_BAR, config.MAIN_DRAIN_LITERS_S, config.DEMO_CHAMBER_BAR, config.DEMO_THRUST_N)
        if any(not math.isfinite(v) or v < 0 for v in values):
            raise ValueError("Simulated pressure, drain rate and thrust must be nonnegative and finite.")
        self.nitrogen = NitrogenSupply()
        self._response = 0.0
        self.lox = Tank(
            LOX,
            capacity_liters=config.CAPACITY_LITERS,
            target_liters=config.TARGET_LITERS,
            flow_kg_s=lox_flow_kg_s,
            open_pressure_bar=lox_pressure_bar,
            pressure_bar_abs=config.LOX_TANK_PRESSURE_BAR_ABS,
            nitrogen=self.nitrogen,
        )
        self.etoh = Tank(
            ETOH,
            capacity_liters=config.CAPACITY_LITERS,
            target_liters=config.TARGET_LITERS,
            flow_kg_s=etoh_flow_kg_s,
            open_pressure_bar=etoh_pressure_bar,
            pressure_bar_abs=config.ETOH_TANK_PRESSURE_BAR_ABS,
            nitrogen=self.nitrogen,
        )

    @property
    def engine_fraction(self) -> float:
        """The lower of the two main flows, as a fraction. Zero unless both tanks deliver liquid."""
        if config.MAIN_DRAIN_LITERS_S == 0:
            return 0.0
        return min(self.lox.main_fraction, self.etoh.main_fraction)

    @property
    def engine_demo_active(self) -> bool:
        return self.engine_fraction > 0

    @property
    def chamber_pressure_bar(self) -> float:
        """Rises slowly with the flow, and drops at once when either flow stops."""
        return config.DEMO_CHAMBER_BAR * min(self._response, self.engine_fraction)

    @property
    def thrust_n(self) -> float:
        if config.DEMO_CHAMBER_BAR == 0:
            return 0.0
        return config.DEMO_THRUST_N * self.chamber_pressure_bar / config.DEMO_CHAMBER_BAR

    def close_valves(self) -> None:
        self._response = 0.0
        self.nitrogen.set_outlet(False)
        self.lox.close_valves()
        self.etoh.close_valves()

    def advance(self, seconds: float) -> None:
        if not math.isfinite(seconds) or seconds < 0:
            raise ValueError("Elapsed time must be nonnegative and finite.")
        # A late sample can span changes in pressure, flow and tank level.
        # Bound each integration step independently of the telemetry rate.
        while seconds > 0:
            step = min(0.05, seconds)
            self.lox.advance(step)
            self.etoh.advance(step)
            target = self.engine_fraction
            gain = -math.expm1(-step / config.DEMO_RESPONSE_SECONDS)
            self._response = min(target, self._response + gain * (target - self._response))
            seconds -= step
