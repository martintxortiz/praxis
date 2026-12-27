"""Fluid pipe segment with Darcy-Weisbach friction and minor losses."""

from __future__ import annotations

import math
from dataclasses import dataclass, field

from simulator.fluid import AMBIENT_PRESSURE_PA, PA_TO_BAR, STANDARD_GRAVITY_M_S2, Fluid


@dataclass
class Line:
    """Pipe or tube segment carrying fluid between two pressure nodes."""

    name: str
    inner_diameter_m: float
    length_m: float
    roughness_m: float = 1.5e-5
    minor_loss_k: float = 1.0
    elevation_change_m: float = 0.0
    mass_flow_kg_s: float = field(default=0.0, init=False)
    inlet_pressure_pa: float = field(default=AMBIENT_PRESSURE_PA, init=False)
    outlet_pressure_pa: float = field(default=AMBIENT_PRESSURE_PA, init=False)
    pressure_drop_pa: float = field(default=0.0, init=False)

    def __post_init__(self) -> None:
        if not self.name:
            raise ValueError("Line name must be non-empty.")
        if not math.isfinite(self.inner_diameter_m) or self.inner_diameter_m <= 0.0:
            raise ValueError("Inner diameter must be positive and finite.")
        if not math.isfinite(self.length_m) or self.length_m < 0.0:
            raise ValueError("Line length must be nonnegative and finite.")
        if not math.isfinite(self.roughness_m) or self.roughness_m < 0.0:
            raise ValueError("Line roughness must be nonnegative and finite.")
        if not math.isfinite(self.minor_loss_k) or self.minor_loss_k < 0.0:
            raise ValueError("Minor loss coefficient must be nonnegative and finite.")
        if not math.isfinite(self.elevation_change_m):
            raise ValueError("Elevation change must be finite.")
        self._area_m2 = math.pi * (self.inner_diameter_m * 0.5) ** 2

    @property
    def area_m2(self) -> float:
        """Internal cross-sectional flow area in square meters."""
        return self._area_m2

    @property
    def inlet_pressure_bar(self) -> float:
        return self.inlet_pressure_pa * PA_TO_BAR

    @property
    def outlet_pressure_bar(self) -> float:
        return self.outlet_pressure_pa * PA_TO_BAR

    def hydrostatic_head_pa(self, fluid: Fluid) -> float:
        """Pressure required to overcome elevation gain from inlet to outlet."""
        return fluid.density_kg_m3 * STANDARD_GRAVITY_M_S2 * self.elevation_change_m

    def friction_factor(self, fluid: Fluid, mass_flow_kg_s: float) -> float:
        """Compute Darcy friction factor using laminar Poiseuille or turbulent Haaland formula."""
        velocity = abs(mass_flow_kg_s) / (fluid.density_kg_m3 * self._area_m2)
        reynolds = fluid.density_kg_m3 * velocity * self.inner_diameter_m / fluid.viscosity_pa_s
        if reynolds < 2300.0:
            # Clamp minimum Reynolds number so friction remains bounded near zero flow.
            return 64.0 / max(reynolds, 64.0)
        rel_roughness = self.roughness_m / self.inner_diameter_m
        inv_sqrt_f = -1.8 * math.log10((rel_roughness / 3.7) ** 1.11 + 6.9 / reynolds)
        return 1.0 / (inv_sqrt_f * inv_sqrt_f)

    def resistance(self, fluid: Fluid, reference_mass_flow_kg_s: float) -> float:
        """Quadratic hydraulic resistance R such that delta_p = R * m_dot * |m_dot|."""
        f_darcy = self.friction_factor(fluid, reference_mass_flow_kg_s)
        total_k = f_darcy * (self.length_m / self.inner_diameter_m) + self.minor_loss_k
        return total_k / (2.0 * fluid.density_kg_m3 * self._area_m2 * self._area_m2)

    def record_state(self, inlet_pressure_pa: float, outlet_pressure_pa: float, mass_flow_kg_s: float) -> None:
        """Store the solved pressures and flow rate for telemetry readout."""
        self.inlet_pressure_pa = inlet_pressure_pa
        self.outlet_pressure_pa = outlet_pressure_pa
        self.mass_flow_kg_s = mass_flow_kg_s
        self.pressure_drop_pa = inlet_pressure_pa - outlet_pressure_pa
