from __future__ import annotations

import math
from dataclasses import dataclass, field

from simulator._validate import require_finite, require_name, require_nonnegative, require_positive
from simulator.fluid import STANDARD_GRAVITY_M_S2, Fluid


@dataclass
class Line:
    name: str
    inner_diameter_m: float
    length_m: float
    roughness_m: float = 1.5e-5
    minor_loss_k: float = 1.0
    elevation_change_m: float = 0.0
    mass_flow_kg_s: float = field(default=0.0, init=False)

    def __post_init__(self) -> None:
        require_name(self.name, "Line name")
        require_positive(self.inner_diameter_m, "Inner diameter")
        require_nonnegative(self.length_m, "Line length")
        require_nonnegative(self.roughness_m, "Line roughness")
        require_nonnegative(self.minor_loss_k, "Minor loss coefficient")
        require_finite(self.elevation_change_m, "Elevation change")
        self._area_m2 = math.pi * (self.inner_diameter_m * 0.5) ** 2

    def hydrostatic_head_pa(self, fluid: Fluid) -> float:
        return fluid.density_kg_m3 * STANDARD_GRAVITY_M_S2 * self.elevation_change_m

    def friction_factor(self, fluid: Fluid, mass_flow_kg_s: float) -> float:
        velocity = abs(mass_flow_kg_s) / (fluid.density_kg_m3 * self._area_m2)
        reynolds = fluid.density_kg_m3 * velocity * self.inner_diameter_m / fluid.viscosity_pa_s
        if reynolds < 2300.0:
            return 64.0 / max(reynolds, 64.0)
        rel_roughness = self.roughness_m / self.inner_diameter_m
        inv_sqrt_f = -1.8 * math.log10((rel_roughness / 3.7) ** 1.11 + 6.9 / reynolds)
        return 1.0 / (inv_sqrt_f * inv_sqrt_f)

    def resistance(self, fluid: Fluid, reference_mass_flow_kg_s: float) -> float:
        f_darcy = self.friction_factor(fluid, reference_mass_flow_kg_s)
        total_k = f_darcy * (self.length_m / self.inner_diameter_m) + self.minor_loss_k
        return total_k / (2.0 * fluid.density_kg_m3 * self._area_m2 * self._area_m2)
