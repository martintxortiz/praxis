"""Actuated valve model with finite stroke time and orifice flow resistance."""

from __future__ import annotations

import math
from dataclasses import dataclass, field

from simulator.fluid import Fluid


@dataclass
class Valve:
    """Two-position actuated valve with linear opening travel."""

    name: str
    orifice_diameter_m: float
    discharge_coefficient: float = 0.65
    stroke_time_s: float = 0.25
    commanded_open: bool = False
    position: float = field(default=0.0)

    def __post_init__(self) -> None:
        if not self.name:
            raise ValueError("Valve name must be non-empty.")
        if not math.isfinite(self.orifice_diameter_m) or self.orifice_diameter_m <= 0.0:
            raise ValueError("Orifice diameter must be positive and finite.")
        if not math.isfinite(self.discharge_coefficient) or not (0.0 < self.discharge_coefficient <= 1.0):
            raise ValueError("Discharge coefficient must be in (0, 1].")
        if not math.isfinite(self.stroke_time_s) or self.stroke_time_s < 0.0:
            raise ValueError("Stroke time must be nonnegative and finite.")
        if not math.isfinite(self.position) or not (0.0 <= self.position <= 1.0):
            raise ValueError("Valve position must be in [0, 1].")
        self._full_area_m2 = math.pi * (self.orifice_diameter_m * 0.5) ** 2

    def command(self, opened: bool) -> None:
        """Set the commanded target state of the valve."""
        self.commanded_open = opened

    def step(self, delta_seconds: float) -> None:
        """Advance valve travel toward the commanded position."""
        if not math.isfinite(delta_seconds) or delta_seconds < 0.0:
            raise ValueError("Time step must be nonnegative and finite.")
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
        """Return True when the valve position is past the midpoint."""
        return self.position >= 0.5

    @property
    def effective_area_m2(self) -> float:
        """Effective discharge area Cd * A scaled by current valve position."""
        return self.discharge_coefficient * self._full_area_m2 * self.position

    def resistance(self, fluid: Fluid) -> float:
        """Quadratic hydraulic resistance R such that delta_p = R * m_dot * |m_dot|."""
        eff_area = self.effective_area_m2
        if eff_area <= 0.0:
            return math.inf
        return 1.0 / (2.0 * fluid.density_kg_m3 * eff_area * eff_area)
