from __future__ import annotations

import math
from dataclasses import dataclass, field

from simulator._validate import require_name, require_nonnegative, require_positive
from simulator.fluid import Fluid


@dataclass
class Valve:
    name: str
    orifice_diameter_m: float
    discharge_coefficient: float = 0.65
    stroke_time_s: float = 0.25
    commanded_open: bool = False
    position: float = field(default=0.0)

    def __post_init__(self) -> None:
        require_name(self.name, "Valve name")
        require_positive(self.orifice_diameter_m, "Orifice diameter")
        if not math.isfinite(self.discharge_coefficient) or not (0.0 < self.discharge_coefficient <= 1.0):
            raise ValueError("Discharge coefficient must be in (0, 1].")
        require_nonnegative(self.stroke_time_s, "Stroke time")
        if not math.isfinite(self.position) or not (0.0 <= self.position <= 1.0):
            raise ValueError("Valve position must be in [0, 1].")
        self._full_area_m2 = math.pi * (self.orifice_diameter_m * 0.5) ** 2

    def command(self, opened: bool) -> None:
        self.commanded_open = opened

    def step(self, delta_seconds: float) -> None:
        require_nonnegative(delta_seconds, "Time step")
        target = 1.0 if self.commanded_open else 0.0
        if self.stroke_time_s == 0.0:
            self.position = target
            return
        max_step = delta_seconds / self.stroke_time_s
        if target > self.position:
            self.position = min(target, self.position + max_step)
        elif target < self.position:
            self.position = max(target, self.position - max_step)

    @property
    def is_open(self) -> bool:
        return self.position >= 0.5

    @property
    def effective_area_m2(self) -> float:
        return self.discharge_coefficient * self._full_area_m2 * self.position

    def resistance(self, fluid: Fluid) -> float:
        eff_area = self.effective_area_m2
        if eff_area <= 0.0:
            return math.inf
        return 1.0 / (2.0 * fluid.density_kg_m3 * eff_area * eff_area)
